import type { Key } from "node:readline";
import type { MonitorSession } from "./dashboard.ts";
import { isObject } from "./events.ts";
import { createReplyInput, draftRows } from "./reply-input.ts";
import { taubeCommand } from "./taube-cli.ts";
import { taubeCliEnv } from "./taube-home.ts";
import { clean, clip, paint, wrapText } from "./terminal-chrome.ts";
import { groupConversations, type Transcript } from "./turns.ts";

export type ReplyEffect =
  | "queue follow-up"
  | "resume (new run)"
  | "continue (new run)";
export type ReplyAvailability =
  | { effect: ReplyEffect; deny: boolean }
  | { reason: string };
export type ReplyReceipt =
  | { status: "queued"; sessionId: string; messageId?: string }
  | { status: "registered"; sessionId: string };
export type ReplyResult = ReplyReceipt | { error: string };
export type ReplyRequest = (
  session: MonitorSession,
  prompt: string,
  deny: boolean,
) => Promise<ReplyResult>;

export const denyNotice =
  "permission requests will be denied unless the run's allowances cover them";

const effects: Record<string, ReplyEffect> = {
  running: "queue follow-up",
  completed: "resume (new run)",
  failed: "continue (new run)",
  interrupted: "continue (new run)",
};

function safeArgument(value: string) {
  return (
    value.length > 0 &&
    !value.startsWith("-") &&
    value.trim() === value &&
    clean(value) === value
  );
}

// The record decides whether a reply can start. Taube decides the effect
// again after it reads the prompt, so the receipt wins over this guess.
export function replyAvailability(
  session: MonitorSession | undefined,
): ReplyAvailability {
  if (!session) return { reason: "Reply unavailable · no session selected" };
  if (session.status === "queued")
    return { reason: "Reply available after start" };
  const effect = Object.hasOwn(effects, session.status)
    ? effects[session.status]
    : undefined;
  if (!effect) return { reason: "Reply unavailable · unknown status" };
  if (!session.acpSessionId)
    return { reason: "Reply unavailable · no ACP ID recorded" };
  if (!session.dispatcher)
    return { reason: "Reply unavailable · no dispatcher recorded" };
  if (!safeArgument(session.id) || !safeArgument(session.dispatcher))
    return { reason: "Reply unavailable · invalid session record" };
  // A new run would inherit caller mode with the monitor as its caller.
  // Taube rejects a changed mode for a running session.
  const deny =
    session.permissionMode === "caller" && effect !== effects.running;
  return { effect, deny };
}

export function replyArgs(session: MonitorSession, deny: boolean) {
  return [
    "dispatch",
    "--session",
    session.id,
    "--dispatcher",
    session.dispatcher ?? "",
    "--detach",
    "--output",
    "json",
    ...(deny ? ["--permission-mode", "deny"] : []),
  ];
}

async function readText(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream)
    if (text.length < 16_384) text += decoder.decode(chunk, { stream: true });
  return text;
}

function oneLine(text: string) {
  return clip(clean(text).replace(/\s+/g, " ").trim(), 400);
}

export function parseReceipt(output: string): ReplyReceipt | undefined {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return;
  }
  if (!isObject(value) || typeof value.sessionId !== "string") return;
  const { sessionId, status, messageId } = value;
  if (!sessionId) return;
  if (status === "registered") return { status, sessionId };
  if (status !== "queued") return;
  return typeof messageId === "string" && messageId
    ? { status, sessionId, messageId }
    : { status, sessionId };
}

// Taube prints a preflight failure as JSON on stdout. Other failures leave
// their diagnostic on stderr.
export function replyError(stdout: string, stderr: string, exit: number) {
  try {
    const value: unknown = JSON.parse(stdout);
    if (isObject(value) && typeof value.error === "string" && value.error)
      return oneLine(value.error);
  } catch {}
  const diagnostic = oneLine(stderr);
  return diagnostic || `Taube could not send the reply (exit ${exit}).`;
}

export async function requestReply(
  session: MonitorSession,
  prompt: string,
  deny: boolean,
  env = taubeCliEnv(),
): Promise<ReplyResult> {
  let child: ReturnType<typeof Bun.spawn<"pipe", "pipe", "pipe">>;
  try {
    child = Bun.spawn(taubeCommand(replyArgs(session, deny), env), {
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
  } catch {
    return { error: "Unable to start Taube." };
  }
  try {
    child.stdin.write(prompt);
    await child.stdin.end();
  } catch {
    // The exit status and diagnostic explain an early exit.
  }
  const [exit, stdout, stderr] = await Promise.all([
    child.exited,
    readText(child.stdout),
    readText(child.stderr),
  ]);
  if (exit !== 0) return { error: replyError(stdout, stderr, exit) };
  return (
    parseReceipt(stdout) ?? {
      error: "Taube returned an invalid reply receipt.",
    }
  );
}

// The latest run of the selected conversation in a fresh snapshot. Taube
// resolves the latest run again, but the monitor rechecks what it can.
export function latestReplyRun(
  selected: MonitorSession | undefined,
  sessions: MonitorSession[],
) {
  if (!selected) return;
  const ids = selected.conversationRunIds ?? [selected.id];
  return groupConversations(sessions).find((run) =>
    (run.conversationRunIds ?? [run.id]).some((id) => ids.includes(id)),
  );
}

type LocalReply = {
  // The runs whose conversation shows this reply.
  sessionIds: string[];
  sessionId: string;
  messageId?: string;
  prompt: string;
  queuedAt: string;
};

function sameConversation(session: MonitorSession, ids: readonly string[]) {
  const runs = session.conversationRunIds ?? [session.id];
  return ids.some((id) => id === session.id || runs.includes(id));
}

type ReadyView = Extract<Transcript, { kind: "ready" }>;

// A queued reply is settled when Taube reports its message or, for a new
// run, when that run has a turn or has ended.
function settled(
  reply: LocalReply,
  view: ReadyView,
  latest: (id: string) => MonitorSession | undefined,
) {
  const { messageId, sessionId } = reply;
  if (messageId !== undefined)
    return (
      view.messages?.some((message) => message.messageId === messageId) ||
      view.turns.some((turn) => turn.messageId === messageId)
    );
  const run = latest(sessionId);
  if (run && run.status !== "running" && run.status !== "queued") return true;
  return view.turns.some(
    (turn) =>
      turn.runId === sessionId ||
      (turn.runId === undefined && view.sessionId === sessionId),
  );
}

function localMessage(reply: LocalReply, view: Transcript) {
  return {
    ...(view.kind === "ready" && view.runs ? { runId: reply.sessionId } : {}),
    queuedAt: reply.queuedAt,
    prompt: reply.prompt,
    messageId: reply.messageId ?? `reply:${reply.sessionId}`,
    status: "queued" as const,
    turnNumber: null,
  };
}

function receiptNotice(receipt: ReplyReceipt) {
  if (receipt.status === "registered")
    return `Reply sent · new run ${receipt.sessionId} registered`;
  return receipt.messageId
    ? "Reply queued · Taube delivers it after the current turn"
    : "Reply accepted · the timeline shows its delivery";
}

export function createSessionReply(options: {
  // The record shown in details.
  selected: () => MonitorSession | undefined;
  // The latest run of the selected conversation, read again before submit.
  latest: () => MonitorSession | undefined;
  // A run by Taube ID from the current watch snapshot.
  find: (id: string) => MonitorSession | undefined;
  request?: ReplyRequest;
  // A reason when the records can no longer be trusted, such as after the
  // watch ended. The status decides --permission-mode deny, so a stale
  // record must not send.
  stale?: () => string | undefined;
  redraw: () => void;
}) {
  let input: ReturnType<typeof createReplyInput> | undefined;
  let openedFor: string | undefined;
  let error: string | undefined;
  let sending = false;
  let notice: { sessionIds: string[]; text: string } | undefined;
  let replies: LocalReply[] = [];
  let overlay:
    | { view: Transcript; count: number; result: Transcript }
    | undefined;

  function close() {
    input = undefined;
    openedFor = undefined;
    error = undefined;
  }

  function open() {
    const session = options.selected();
    if (!session || input) return;
    const availability = replyAvailability(session);
    if ("reason" in availability) {
      notice = { sessionIds: [session.id], text: availability.reason };
      return;
    }
    notice = undefined;
    input = createReplyInput();
    openedFor = session.id;
    error = undefined;
  }

  function finish(
    session: MonitorSession,
    prompt: string,
    result: ReplyResult,
  ) {
    sending = false;
    if ("error" in result) {
      error = result.error;
      return;
    }
    const messageId = result.status === "queued" ? result.messageId : undefined;
    // Without a message ID, the turn stream alone shows the delivery. A
    // reply is never matched by its text.
    if (result.status === "registered" || messageId)
      replies.push({
        sessionIds: [session.id, result.sessionId],
        sessionId: result.sessionId,
        messageId,
        prompt,
        queuedAt: new Date().toISOString(),
      });
    notice = {
      sessionIds: [session.id, result.sessionId],
      text: receiptNotice(result),
    };
    close();
  }

  function submit() {
    if (!input || sending) return;
    const prompt = input.text;
    if (!prompt.trim()) {
      error = "Type a reply first.";
      return;
    }
    const stale = options.stale?.();
    if (stale) {
      error = stale;
      return;
    }
    const session = options.latest();
    const availability = replyAvailability(session);
    if (!session || "reason" in availability) {
      error = "reason" in availability ? availability.reason : undefined;
      return;
    }
    if (!options.request) {
      error = "Replies need the live monitor. The demo sends nothing.";
      return;
    }
    error = undefined;
    sending = true;
    options
      .request(session, prompt, availability.deny)
      .catch(() => ({ error: "Unable to send the reply." }))
      .then((result) => {
        finish(session, prompt, result);
        options.redraw();
      });
  }

  function validate() {
    if (!input) return;
    const session = options.selected();
    if (session && openedFor && sameConversation(session, [openedFor])) return;
    if (sending) return;
    close();
    if (session)
      notice = {
        sessionIds: [session.id],
        text: "Reply closed · session changed",
      };
  }

  function footer() {
    if (sending) return "Sending reply…";
    // The footer follows the record on screen. Submit checks again.
    const effect = replyAvailability(options.selected());
    if ("reason" in effect) return effect.reason;
    return effect.deny ? `${effect.effect} · ${denyNotice}` : effect.effect;
  }

  return {
    open,
    close,
    validate,
    get isOpen() {
      return input !== undefined;
    },
    get draft() {
      return input?.text;
    },
    key(text: string | undefined, key: Key) {
      if (!input || sending) return;
      const before = input.text;
      const action = input.key(text, key);
      if (action === "close") close();
      else if (action === "send") submit();
      // Only an edit dismisses the error. F2, F3 and navigation keep it.
      else if (input.text !== before) error = undefined;
    },
    // Rows of the open input for a content width: draft, error, footer.
    rows(width: number) {
      if (!input) return [];
      const errors = error
        ? wrapText(error, width)
            .slice(0, 3)
            .map((line) => paint(line, "failed"))
        : [];
      const notes = wrapText(footer(), width)
        .slice(0, 3)
        .map((line) => paint(line, "label"));
      return [...draftRows(input.text, width, 6), ...errors, ...notes];
    },
    hints: "Enter send  Alt+Enter/Ctrl+O new line  Esc close",
    message(session: MonitorSession | undefined) {
      if (!notice || !session) return;
      return sameConversation(session, notice.sessionIds)
        ? notice.text
        : undefined;
    },
    dismiss() {
      notice = undefined;
    },
    // Show sent replies as queued in the timeline until Taube reports them.
    // Until the turns can be read, the local receipt stays on screen.
    transcript(view: Transcript | undefined) {
      if (!view || !replies.length) return view;
      const session = options.selected();
      if (view.kind === "ready")
        replies = replies.filter(
          (reply) => !settled(reply, view, options.find),
        );
      const shown = session
        ? replies.filter((reply) => sameConversation(session, reply.sessionIds))
        : [];
      if (!shown.length) return view;
      if (overlay?.view === view && overlay.count === shown.length)
        return overlay.result;
      const result: Transcript = {
        ...view,
        messages: [
          ...(view.messages ?? []),
          ...shown.map((reply) => localMessage(reply, view)),
        ],
      };
      overlay = { view, count: shown.length, result };
      return result;
    },
  };
}
