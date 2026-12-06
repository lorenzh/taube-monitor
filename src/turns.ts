import type { MonitorSession } from "./dashboard.ts";
import { isObject, type Session, statuses } from "./events.ts";
import { taubeCommand } from "./taube-cli.ts";
import { taubeCliEnv } from "./taube-home.ts";

export type WatchScope =
  | { kind: "all" | "mine" }
  | { kind: "dispatcher"; id: string };

export function scopeArgs(scope: WatchScope) {
  return scope.kind === "dispatcher"
    ? ["--dispatcher", scope.id]
    : [`--${scope.kind}`];
}

type Delivery = {
  messageId: string;
  status: "queued" | "delivered" | "discarded" | "unknown";
  turnNumber: number | null;
};

export type Turn = {
  runId?: string;
  messageId?: string;
  number: number;
  startedAt: string;
  finishedAt: string | null;
  status: Session["status"];
  stopReason: string | null;
  prompt: string;
  response: string;
};

export type Transcript = { sessionId: string } & (
  | {
      kind: "ready";
      turns: Turn[];
      messages?: Delivery[];
      incomplete?: boolean;
    }
  | { kind: "loading" | "unavailable" | "unsupported" | "error" }
);

function isTurn(value: unknown, index: number): value is Turn {
  return (
    isObject(value) &&
    value.number === index + 1 &&
    (value.messageId === undefined || typeof value.messageId === "string") &&
    typeof value.startedAt === "string" &&
    (value.finishedAt === null || typeof value.finishedAt === "string") &&
    statuses.some((status) => value.status === status) &&
    (value.stopReason === null || typeof value.stopReason === "string") &&
    typeof value.prompt === "string" &&
    typeof value.response === "string"
  );
}

function isDelivery(value: unknown): value is Delivery {
  return (
    isObject(value) &&
    typeof value.messageId === "string" &&
    (value.status === "queued" ||
      value.status === "delivered" ||
      value.status === "discarded" ||
      value.status === "unknown") &&
    (value.turnNumber === null ||
      (typeof value.turnNumber === "number" &&
        Number.isInteger(value.turnNumber) &&
        value.turnNumber >= 1))
  );
}

function parseSnapshot(line: string, sessionId: string): Transcript {
  const value: unknown = JSON.parse(line);
  if (
    !isObject(value) ||
    value.sessionId !== sessionId ||
    typeof value.available !== "boolean" ||
    !Array.isArray(value.turns) ||
    !value.turns.every(isTurn) ||
    (value.messages !== undefined &&
      !(Array.isArray(value.messages) && value.messages.every(isDelivery))) ||
    (!value.available && value.turns.length !== 0)
  )
    throw new Error();
  return value.available
    ? {
        sessionId,
        kind: "ready",
        turns: value.turns,
        ...(value.messages ? { messages: value.messages } : {}),
      }
    : { sessionId, kind: "unavailable" };
}

async function* snapshotLines(stream: ReadableStream<Uint8Array>) {
  const parts: string[] = [];
  for await (const chunk of stream.pipeThrough(
    new TextDecoderStream("utf-8", { fatal: true }),
  )) {
    let start = 0;
    for (
      let end = chunk.indexOf("\n");
      end >= 0;
      end = chunk.indexOf("\n", start)
    ) {
      parts.push(chunk.slice(start, end));
      yield parts.join("");
      parts.length = 0;
      start = end + 1;
    }
    if (start < chunk.length) parts.push(chunk.slice(start));
  }
  if (parts.length) yield parts.join("");
}

function unsupported(text: string) {
  return text
    .split("\n")
    .some(
      (line) =>
        /\busage:\s*taube sessions\b(?!\s+turns\b)/i.test(line) ||
        (/(unknown|unrecogni[sz]ed|unsupported|invalid|unexpected|no such).*?(command|argument|option|flag|action|verb)/i.test(
          line,
        ) &&
          /\bturns\b|--watch\b/i.test(line)),
    );
}

// Drain stderr concurrently, retaining only enough to recognize old CLIs.
// Neither diagnostic text nor parser exceptions enter the dashboard.
async function unsupportedStderr(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let prefix = "";
  for await (const chunk of stream) {
    if (prefix.length < 4096) {
      prefix += decoder.decode(chunk.subarray(0, 4096 - prefix.length), {
        stream: true,
      });
    }
  }
  return unsupported(prefix);
}

function spawnTurns(argv: string[]) {
  const env = taubeCliEnv();
  return Bun.spawn(taubeCommand(argv, env), {
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function watchTurns(
  scope: WatchScope,
  sessionId: string,
  signal: AbortSignal,
  publish: (view: Transcript) => void,
  spawn: typeof spawnTurns,
  watch: boolean,
) {
  if (!sessionId || sessionId.startsWith("-") || sessionId.includes("\0"))
    throw new Error();
  const child = spawn([
    "sessions",
    "turns",
    sessionId,
    ...(watch ? ["--watch"] : []),
    ...scopeArgs(scope),
  ]);
  let escalation: ReturnType<typeof setTimeout> | undefined;
  function stop() {
    if (escalation || child.exitCode !== null || child.signalCode !== null)
      return;
    child.kill();
    escalation = setTimeout(() => child.kill("SIGKILL"), 250);
  }
  signal.addEventListener("abort", stop, { once: true });
  const diagnostic = unsupportedStderr(child.stderr).catch(() => false);
  let received = false;
  let invalid = false;
  let oldCli = false;
  try {
    for await (const line of snapshotLines(child.stdout)) {
      if (signal.aborted) break;
      if (!line.trim()) continue;
      if (!received && !line.trimStart().startsWith("{") && unsupported(line)) {
        oldCli = true;
        break;
      }
      publish(parseSnapshot(line, sessionId));
      received = true;
    }
  } catch {
    invalid = true;
  } finally {
    if (oldCli || invalid || signal.aborted) stop();
    const [exit, oldDiagnostic] = await Promise.all([child.exited, diagnostic]);
    clearTimeout(escalation);
    signal.removeEventListener("abort", stop);
    if (!signal.aborted && (exit !== 0 || !received || invalid)) {
      publish({
        sessionId,
        kind: !received && (oldCli || oldDiagnostic) ? "unsupported" : "error",
      });
    }
  }
}

const sampleMessages: Record<string, [string, string][]> = {
  "sample-01": [
    [
      'Review the **catalog parser**.\n\n```json\n{"module":"index","limit":20}\n```',
      [
        "## Parser review",
        "",
        "Both cases match the **catalog schema**.",
        "",
        "- Missing names are skipped.",
        "- Numeric IDs retain their precision.",
        "",
        "| Module | Result |",
        "| --- | --- |",
        "| Index | Pass |",
        "",
        "```text",
        "  checked 2 records",
        "```",
      ].join("\n"),
    ],
    ["Summarize the result.", "The parser handles both records."],
  ],
  "sample-02": [
    [
      "Run the catalog test suite.",
      '{"suite":"catalog","result":"failed","count":{"expected":2,"actual":1}}',
    ],
  ],
  "sample-03": [
    ["Check the README command.", "The command matches the current syntax."],
  ],
};

export function sampleTranscript(session: MonitorSession): Transcript {
  const start = Date.parse(session.startedAt ?? "2026-01-01T10:00:00Z");
  if (!Object.hasOwn(sampleMessages, session.id) || !Number.isFinite(start))
    return { sessionId: session.id, kind: "unavailable" };
  const messages = sampleMessages[session.id];
  return {
    sessionId: session.id,
    kind: "ready",
    turns: messages.map(([prompt, answer], index) => {
      const last = index === messages.length - 1;
      const status = last ? session.status : "completed";
      return {
        number: index + 1,
        startedAt: new Date(start + index * 1000).toISOString(),
        finishedAt: last
          ? (session.finishedAt ?? null)
          : new Date(start + (index + 1) * 1000).toISOString(),
        status,
        prompt,
        response:
          status === "running"
            ? answer.split(" ").slice(0, 3).join(" ")
            : answer,
        stopReason: null,
      };
    }),
  };
}

function conversationRuns(
  selected: MonitorSession,
  sessions: readonly MonitorSession[],
) {
  if (!selected.acpSessionId)
    return { ids: [selected.id], incomplete: !!selected.resumedFromSessionId };

  const matching = new Map(
    sessions
      .filter(
        (run) =>
          run.target === selected.target &&
          run.acpSessionId === selected.acpSessionId,
      )
      .map((run) => [run.id, run]),
  );
  matching.set(selected.id, selected);
  const ancestors = new Set([selected.id]);
  let root = selected;
  while (root.resumedFromSessionId) {
    const parent = matching.get(root.resumedFromSessionId);
    if (!parent || ancestors.has(parent.id)) break;
    ancestors.add(parent.id);
    root = parent;
  }

  const children = new Map<string, MonitorSession[]>();
  for (const run of matching.values()) {
    if (!run.resumedFromSessionId) continue;
    const siblings = children.get(run.resumedFromSessionId) ?? [];
    siblings.push(run);
    children.set(run.resumedFromSessionId, siblings);
  }
  const ids = new Set<string>();
  const pending = [root];
  while (pending.length) {
    const run = pending.pop();
    if (!run || ids.has(run.id)) continue;
    ids.add(run.id);
    const next = children.get(run.id);
    if (next)
      pending.push(
        ...next.sort(
          (a, b) =>
            (b.startedAt ?? "").localeCompare(a.startedAt ?? "") ||
            b.id.localeCompare(a.id),
        ),
      );
  }
  return { ids: [...ids], incomplete: !!root.resumedFromSessionId };
}

export function groupConversations(sessions: MonitorSession[]) {
  const byId = new Map(sessions.map((run) => [run.id, run]));
  const grouped = new Set<string>();
  const entries: MonitorSession[] = [];
  for (const run of sessions) {
    if (!run.resumedFromSessionId || grouped.has(run.id)) continue;
    const { ids } = conversationRuns(run, sessions);
    if (ids.length < 2) continue;
    const latest = byId.get(ids[ids.length - 1]);
    if (!latest) continue;
    for (const id of ids) grouped.add(id);
    entries.push({
      ...latest,
      requestId:
        latest.requestId ??
        ids.map((id) => byId.get(id)?.requestId).find(Boolean),
      conversationRunIds: ids,
    });
  }
  return [...sessions.filter((run) => !grouped.has(run.id)), ...entries];
}

function combinedTranscript(
  sessionId: string,
  ids: string[],
  snapshots: ReadonlyMap<string, Transcript>,
  missingAncestor: boolean,
): Transcript {
  const turns: Turn[] = [];
  const messages: Delivery[] = [];
  let ready = false;
  let incomplete = missingAncestor;
  for (const id of ids) {
    const snapshot = snapshots.get(id);
    if (snapshot?.kind !== "ready") {
      incomplete ||= snapshot !== undefined;
      continue;
    }
    ready = true;
    const offset = turns.length;
    for (const turn of snapshot.turns)
      turns.push({
        ...turn,
        number: offset + turn.number,
        ...(ids.length > 1 ? { runId: id } : {}),
      });
    for (const message of snapshot.messages ?? [])
      messages.push({
        ...message,
        turnNumber:
          message.turnNumber === null ? null : offset + message.turnNumber,
      });
  }
  if (!ready) {
    const active = snapshots.get(ids[ids.length - 1]);
    if (!active || active.kind === "ready")
      return { sessionId, kind: "loading" };
    return { sessionId, kind: active.kind };
  }
  return {
    sessionId,
    kind: "ready",
    turns,
    ...(messages.length ? { messages } : {}),
    ...(incomplete ? { incomplete: true } : {}),
  };
}

export function createTurnReader(
  scope: WatchScope | { kind: "demo" },
  redraw: () => void,
  spawn = spawnTurns,
) {
  let view: Transcript | undefined;
  let controller: AbortController | undefined;
  let job = Promise.resolve();
  let selected: MonitorSession | undefined;
  let knownSessions: readonly MonitorSession[] | undefined;
  let conversation: ReturnType<typeof conversationRuns> | undefined;
  function inspect(
    session: MonitorSession | undefined,
    sessions?: readonly MonitorSession[],
  ) {
    if (session === selected && sessions === knownSessions) return;
    selected = session;
    knownSessions = sessions;
    const next = session && conversationRuns(session, sessions ?? []);
    if (
      scope.kind !== "demo" &&
      view?.sessionId === session?.id &&
      conversation?.incomplete === next?.incomplete &&
      conversation?.ids.length === next?.ids.length &&
      next?.ids.every((id, i) => conversation?.ids[i] === id)
    )
      return;
    conversation = next;
    controller?.abort();
    controller = undefined;
    view = undefined;
    if (!session || !next) return;
    if (scope.kind === "demo") {
      view = sampleTranscript(session);
      redraw();
      return;
    }
    const sessionId = session.id;
    const current = new AbortController();
    controller = current;
    view = { sessionId, kind: "loading" };
    const snapshots = new Map<string, Transcript>();
    function publish(snapshot: Transcript) {
      if (current.signal.aborted) return;
      snapshots.set(snapshot.sessionId, snapshot);
      if (snapshot.sessionId !== next.ids[next.ids.length - 1]) return;
      view =
        next.ids.length === 1 && !next.incomplete
          ? snapshot
          : combinedTranscript(sessionId, next.ids, snapshots, next.incomplete);
      redraw();
    }
    // A replacement may start only after the previous child has exited.
    job = job.then(async () => {
      for (const [index, id] of next.ids.entries()) {
        if (current.signal.aborted) return;
        try {
          await watchTurns(
            scope,
            id,
            current.signal,
            publish,
            spawn,
            index === next.ids.length - 1,
          );
        } catch {
          publish({ sessionId: id, kind: "error" });
        }
      }
    });
  }
  return {
    inspect,
    get view() {
      return view;
    },
    close() {
      inspect(undefined);
      return job;
    },
  };
}
