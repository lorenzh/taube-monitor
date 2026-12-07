import type { MonitorSession } from "./dashboard.ts";
import { isObject } from "./events.ts";
import { taubeCommand } from "./taube-cli.ts";
import { taubeCliEnv } from "./taube-home.ts";
import { clean } from "./terminal-chrome.ts";
import { groupConversations, scopeArgs, type WatchScope } from "./turns.ts";

type StopResult = "accepted" | "unsupported" | "invalid" | "failed";

const messages = {
  sending: "Sending stop request…",
  accepted: "Stop requested. Waiting for Taube…",
  unsupported: "This Taube CLI does not support session stop.",
  invalid: "Taube returned an invalid stop receipt.",
  failed: "Unable to request session stop.",
};

function stoppable(session: MonitorSession | undefined) {
  return (
    (session?.status === "running" || session?.status === "queued") &&
    session.id.length > 0 &&
    !session.id.startsWith("-") &&
    session.id.trim() === session.id &&
    clean(session.id) === session.id
  );
}

export function latestStopRun(
  selectedId: string | undefined,
  sessions: MonitorSession[],
) {
  if (selectedId === undefined) return;
  // A resume can reach the watch stream before its new row reaches the screen.
  return groupConversations(sessions).find(({ id }) => id === selectedId);
}

async function readStopOutput(stream: ReadableStream<Uint8Array>) {
  const buffer = new Uint8Array(8192);
  let size = 0;
  for await (const chunk of stream) {
    if (size + chunk.length <= buffer.length) buffer.set(chunk, size);
    size += chunk.length;
  }
  if (size > buffer.length) return;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      buffer.subarray(0, size),
    );
  } catch {
    return undefined;
  }
}

function unsupported(text: string | undefined) {
  return text
    ?.split("\n")
    .some(
      (line) =>
        /\busage:\s*taube sessions\b(?!\s+stop\b)/i.test(line) ||
        (/\b(unknown|unrecogni[sz]ed|unsupported|invalid|unexpected|no such)\b.*?\b(command|subcommand|argument|action|verb)\b/i.test(
          line,
        ) &&
          /\bstop\b/i.test(line)),
    );
}

export async function requestSessionStop(
  scope: WatchScope,
  sessionId: string,
  env = taubeCliEnv(),
): Promise<StopResult> {
  try {
    const child = Bun.spawn(
      taubeCommand(["sessions", "stop", sessionId, ...scopeArgs(scope)], env),
      {
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: 10_000,
        killSignal: "SIGKILL",
      },
    );
    child.unref();
    const [exit, output, diagnostic] = await Promise.all([
      child.exited,
      readStopOutput(child.stdout),
      readStopOutput(child.stderr),
    ]);
    if (exit !== 0)
      return unsupported(diagnostic) || unsupported(output)
        ? "unsupported"
        : "failed";
    try {
      const receipt: unknown = JSON.parse(output ?? "");
      if (
        isObject(receipt) &&
        receipt.sessionId === sessionId &&
        receipt.status === "stopping"
      )
        return "accepted";
    } catch {
      return "invalid";
    }
    return "invalid";
  } catch {
    return "failed";
  }
}

export function createSessionStop(
  selected: () => MonitorSession | undefined,
  request: ((id: string) => Promise<StopResult>) | undefined,
  redraw: () => void,
) {
  const requests = new Map<string, StopResult | "sending">();
  let confirmation: string | undefined;
  let shown = false;
  let notice: string | undefined;
  let supported = true;

  function canStop(run: MonitorSession | undefined) {
    if (!request || !supported || !run || !stoppable(run)) return false;
    const state = requests.get(run.id);
    return state !== "sending" && state !== "accepted";
  }

  function cancel() {
    confirmation = undefined;
    shown = false;
  }

  function validate() {
    if (confirmation === undefined) return;
    const run = selected();
    if (run?.id === confirmation && canStop(run)) return;
    cancel();
    notice = "Stop canceled. The selected run is no longer available to stop.";
  }

  return {
    canStop,
    validate,
    cancel,
    get confirmation() {
      return confirmation;
    },
    setShown(value: boolean) {
      shown = value;
    },
    open() {
      const run = selected();
      if (confirmation !== undefined || !run || !canStop(run)) return;
      notice = undefined;
      confirmation = run.id;
    },
    confirm() {
      validate();
      if (!request || !shown || confirmation === undefined) return;
      const id = confirmation;
      cancel();
      requests.set(id, "sending");
      void request(id).then((result) => {
        requests.set(id, result);
        if (result === "unsupported") {
          supported = false;
          notice = messages.unsupported;
          cancel();
        }
        redraw();
      });
    },
    message(run: MonitorSession | undefined) {
      if (notice) return notice;
      const state = run && stoppable(run) && requests.get(run.id);
      if (state) return messages[state];
    },
  };
}
