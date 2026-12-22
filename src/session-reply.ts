import type { Key } from "node:readline";
import { hostArgs, matchesHost, scopedId } from "./hosts.ts";
import { createReplyInput, draftRows } from "./reply-input.ts";
import {
  type ActorState,
  createInterruptConfirmation,
  type InterruptPlan,
  type InterruptRequest,
  type InterruptResult,
  interruptAvailability,
  ownershipText,
} from "./session-interrupt.ts";
import type { MonitorSession } from "./state/session.ts";
import { groupConversations } from "./state/session-lineage.ts";
import { isObject } from "./taube/values.ts";
import { runWithPrompt, safeArgument } from "./taube-cli.ts";
import { taubeCliEnv } from "./taube-home.ts";
import { oneLine, paint, wrapText } from "./terminal-chrome.ts";
import type { Transcript } from "./turns.ts";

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
  if (
    !safeArgument(session.rawId ?? session.id) ||
    !safeArgument(session.dispatcher)
  )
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
    session.rawId ?? session.id,
    "--dispatcher",
    session.dispatcher ?? "",
    "--detach",
    "--output",
    "json",
    ...hostArgs(session.host, session.masterGeneration),
    ...(deny ? ["--permission-mode", "deny"] : []),
  ];
}

export function parseReceipt(
  output: string,
  host?: string,
): ReplyReceipt | undefined {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return;
  }
  if (
    !isObject(value) ||
    !matchesHost(value.host, host) ||
    typeof value.sessionId !== "string"
  )
    return;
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
  const run = await runWithPrompt(replyArgs(session, deny), prompt, env, {
    timeout: 30_000,
  });
  if (!run) return { error: "Unable to start Taube." };
  const { exit, stdout, stderr } = run;
  if (exit !== 0) return { error: replyError(stdout, stderr, exit) };
  return (
    parseReceipt(stdout, session.host) ?? {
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

export type InputMode = "reply" | "interrupt";

const interruptEffect = "interrupt and send · cancels the running turn";
const forcedStopNotice =
  "Forced stop: the turn ignored the interrupt, the run ended and your message was discarded. Press Esc, then reply to continue the run.";
const interruptNotices = {
  delivered: "Interrupted · your message started the next turn",
  queued: "Nothing was interrupted · your message is queued as a follow-up",
};

function replyFooter(session: MonitorSession | undefined) {
  const effect = replyAvailability(session);
  if ("reason" in effect) return effect.reason;
  return effect.deny ? `${effect.effect} · ${denyNotice}` : effect.effect;
}

function interruptFooter(
  session: MonitorSession | undefined,
  actor: ActorState,
) {
  const plan = interruptAvailability(session, actor);
  if ("reason" in plan) return plan.reason;
  return plan.force
    ? `${interruptEffect} · ${ownershipText(plan)}`
    : interruptEffect;
}

function samePlan(plan: InterruptPlan, next: InterruptPlan) {
  return (
    plan.sessionId === next.sessionId &&
    plan.owner === next.owner &&
    plan.force === next.force
  );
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
  // The monitor's own identity and the sender of "Interrupt and send".
  actor?: ActorState;
  interrupt?: InterruptRequest;
  redraw: () => void;
}) {
  const confirmation = createInterruptConfirmation();
  let mode: InputMode = "reply";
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
    confirmation.close();
  }

  function open(next: InputMode = "reply") {
    const session = options.selected();
    if (!session || input) return;
    const stale = options.stale?.();
    if (stale) {
      notice = { sessionIds: [session.id], text: stale };
      return;
    }
    const availability =
      next === "reply"
        ? replyAvailability(session)
        : interruptAvailability(session, options.actor);
    if ("reason" in availability) {
      notice = { sessionIds: [session.id], text: availability.reason };
      return;
    }
    notice = undefined;
    mode = next;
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
    const id =
      session.rawId && session.host
        ? scopedId(session.host, result.sessionId)
        : result.sessionId;
    const messageId = result.status === "queued" ? result.messageId : undefined;
    // Without a message ID, the turn stream alone shows the delivery. A
    // reply is never matched by its text.
    if (result.status === "registered" || messageId)
      replies.push({
        sessionIds: [session.id, id],
        sessionId: id,
        messageId,
        prompt,
        queuedAt: new Date().toISOString(),
      });
    notice = {
      sessionIds: [session.id, id],
      text: receiptNotice(result),
    };
    close();
  }

  // Whether the draft may go out at all. Sets the error otherwise.
  function ready(prompt: string) {
    error = prompt.trim() ? options.stale?.() : "Type a reply first.";
    return error === undefined;
  }

  function finishInterrupt(
    plan: InterruptPlan,
    prompt: string,
    result: InterruptResult,
  ) {
    sending = false;
    if ("error" in result) {
      error = result.error;
      return;
    }
    if (result.status === "forced_stop") {
      error = forcedStopNotice;
      return;
    }
    const id =
      plan.rawId && plan.host
        ? scopedId(plan.host, result.sessionId)
        : result.sessionId;
    const sessionIds = [plan.sessionId, id];
    if (result.status === "queued")
      replies.push({
        sessionIds,
        sessionId: id,
        messageId: result.messageId,
        prompt,
        queuedAt: new Date().toISOString(),
      });
    notice = { sessionIds, text: interruptNotices[result.status] };
    close();
  }

  // The latest run may have ended or changed owner since the dialog opened.
  function currentPlan() {
    return interruptAvailability(options.latest(), options.actor);
  }

  function askInterrupt() {
    const plan = currentPlan();
    if ("reason" in plan) error = plan.reason;
    else confirmation.open(plan);
  }

  // Drop a confirmation that no longer describes the latest run.
  function checkConfirmation() {
    const confirmed = confirmation.plan;
    if (!confirmed) return true;
    const next = currentPlan();
    const stale = options.stale?.();
    if (!stale && !("reason" in next) && samePlan(confirmed, next)) return true;
    confirmation.close();
    error =
      stale ??
      ("reason" in next ? next.reason : "The run changed. Confirm again.");
    return false;
  }

  function sendInterrupt(plan: InterruptPlan) {
    if (!input || !ready(input.text)) return;
    const prompt = input.text;
    const next = currentPlan();
    if ("reason" in next || !samePlan(plan, next)) {
      error =
        "reason" in next ? next.reason : "The run changed. Confirm again.";
      return;
    }
    if (!options.interrupt) {
      error = "Interrupt needs the live monitor. The demo sends nothing.";
      return;
    }
    sending = true;
    options
      .interrupt(plan, prompt)
      .catch(() => ({ error: "Unable to send the interrupt." }))
      .then((result) => {
        finishInterrupt(plan, prompt, result);
        options.redraw();
      });
  }

  function confirmKey(key: Key) {
    if (!checkConfirmation()) return;
    const plan = confirmation.key(key);
    if (plan) sendInterrupt(plan);
  }

  function submit() {
    if (!input || sending) return;
    const prompt = input.text;
    if (!ready(prompt)) return;
    if (mode === "interrupt") {
      askInterrupt();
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
    if (session && openedFor && sameConversation(session, [openedFor])) {
      checkConfirmation();
      return;
    }
    if (sending) return;
    close();
    if (session)
      notice = {
        sessionIds: [session.id],
        text: "Reply closed · session changed",
      };
  }

  function footer() {
    if (sending) return mode === "reply" ? "Sending reply…" : "Interrupting…";
    // The footer follows the record on screen. Submit checks again.
    return mode === "reply"
      ? replyFooter(options.selected())
      : interruptFooter(options.selected(), options.actor);
  }

  function editKey(text: string | undefined, key: Key) {
    if (!input) return;
    const before = input.text;
    const action = input.key(text, key);
    if (action === "close") close();
    else if (action === "send") submit();
    // Only an edit dismisses the error. F2, F3 and navigation keep it.
    else if (input.text !== before) error = undefined;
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
      if (confirmation.plan) confirmKey(key);
      else editKey(text, key);
    },
    // The open "Interrupt and send" confirmation, if any.
    get confirmation() {
      return confirmation.dialog;
    },
    setShown: confirmation.setShown,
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
    get hints() {
      const enter = mode === "reply" ? "send" : "confirm";
      return `Enter ${enter}  Alt+Enter/Ctrl+O new line  Esc close`;
    },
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
          (reply) =>
            !session ||
            !sameConversation(session, reply.sessionIds) ||
            !settled(reply, view, options.find),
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
