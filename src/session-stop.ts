import { matchesHost } from "./hosts.ts";
import type { MonitorSession } from "./state/session.ts";
import { type GroupEntry, listEntries } from "./state/session-groups.ts";
import { groupConversations } from "./state/session-lineage.ts";
import { spawnResolvedTaube } from "./taube/process.ts";
import { resolveTaube } from "./taube/resolve.ts";
import { isObject } from "./taube/values.ts";
import { taubeCliEnv } from "./taube-home.ts";
import { clean } from "./terminal-chrome.ts";
import { scopeArgs, type WatchScope } from "./turns.ts";

type GroupStopReport = { message: string };
type StopResult = "accepted" | "unsupported" | "invalid" | "failed";

const messages = {
  sending: "Sending stop request…",
  accepted: "Stop requested. Waiting for Taube…",
  unsupported: "This Taube CLI does not support session stop.",
  invalid: "Taube returned an invalid stop receipt.",
  failed: "Unable to request session stop.",
};

function stoppable(session: MonitorSession | undefined) {
  const id = session?.rawId ?? session?.id ?? "";
  return (
    (session?.status === "running" || session?.status === "queued") &&
    id.length > 0 &&
    !id.startsWith("-") &&
    id.trim() === id &&
    clean(id) === id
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
    const child = spawnResolvedTaube(
      resolveTaube(env),
      ["sessions", "stop", sessionId, ...scopeArgs(scope)],
      {
        env,
        timeout: 10_000,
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
        matchesHost(receipt.host, scope.host) &&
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

export function groupStopReason(group: GroupEntry) {
  const active = group.members.filter(
    (s) => s.status === "running" || s.status === "queued",
  );
  if (!group.summary.dispatcher || active.some((s) => !s.dispatcher))
    return "F3 disabled · missing recorded dispatcher";
  if (!active.length) return "No running or queued members";
}

export async function stopGroup(
  key: string,
  refresh: () => Promise<MonitorSession[]>,
  request: typeof requestSessionStop,
) {
  const entry = listEntries(await refresh()).find(
    (e) => e.kind === "group" && e.group.key === key,
  );
  if (entry?.kind !== "group") return "Group no longer available";
  const reason = groupStopReason(entry.group);
  if (reason) return reason;
  const outcomes = await Promise.all(
    entry.group.members
      .filter((s) => s.status === "running" || s.status === "queued")
      .map(async (s) => {
        if (!stoppable(s) || !s.dispatcher) return `${s.id} · invalid run`;
        const result = await request(
          {
            kind: "dispatcher",
            id: s.dispatcher,
            ...(s.host && { host: s.host }),
            ...(s.masterGeneration && { masterGeneration: s.masterGeneration }),
          },
          s.rawId ?? s.id,
        );
        return result === "accepted"
          ? undefined
          : `${s.group?.label ?? s.id} · ${messages[result]}`;
      }),
  );
  return outcomes.filter(Boolean).join("  ") || "Group stop requested.";
}

export function createSessionStop(
  selected: () => MonitorSession | undefined,
  request: ((id: string) => Promise<StopResult | GroupStopReport>) | undefined,
  redraw: () => void,
) {
  const requests = new Map<string, StopResult | GroupStopReport | "sending">();
  let confirmation: string | undefined;
  let shown = false;
  let notice: string | undefined;
  const unsupportedHosts = new Set<string>();

  function canStop(run: MonitorSession | undefined) {
    if (
      !request ||
      !run ||
      unsupportedHosts.has(run.host ?? "local") ||
      !stoppable(run)
    )
      return false;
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
      const host = selected()?.host ?? "local";
      cancel();
      requests.set(id, "sending");
      void request(id).then((result) => {
        requests.set(id, result);
        if (result === "unsupported") {
          unsupportedHosts.add(host);
        }
        redraw();
      });
    },
    message(run: MonitorSession | undefined) {
      if (notice) return notice;
      const state = run && requests.get(run.id);
      if (typeof state === "object") return state.message;
      if (!stoppable(run)) return;
      if (state) return messages[state];
    },
  };
}
