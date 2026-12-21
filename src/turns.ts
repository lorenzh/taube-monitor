import type {
  TurnMessage,
  TurnEvent as WireEvent,
  InterruptedBy as WireInterruptedBy,
  Turn as WireTurn,
} from "@losoft/taube/contract";
import type { MemberReader } from "./group-page.ts";
import { hostArgs, matchesHost } from "./hosts.ts";
import type { Loose, MonitorSession, Session } from "./state/session.ts";
import { inspectedRuns } from "./state/session-lineage.ts";
import { spawnResolvedTaube } from "./taube/process.ts";
import { resolveTaube } from "./taube/resolve.ts";
import { createTurnDeltaReader } from "./taube/turn-deltas.ts";
import { isObject, isSessionStatus } from "./taube/values.ts";
import { taubeCliEnv } from "./taube-home.ts";

export type WatchScope = (
  | { kind: "all" | "mine" }
  | { kind: "dispatcher"; id: string }
) & { host?: string; masterGeneration?: string };

export function scopeArgs(scope: WatchScope) {
  const args =
    scope.kind === "dispatcher"
      ? ["--dispatcher", scope.id]
      : [`--${scope.kind}`];
  return [...args, ...hostArgs(scope.host, scope.masterGeneration)];
}

type Kind<Type extends WireEvent["type"]> = Extract<WireEvent, { type: Type }>;
// The fields of a turn event that the monitor checks and shows. The fields
// of a permission that it does not require are absent from older journals.
export type TurnEvent =
  | Kind<"text">
  | Kind<"selection">
  | Loose<
      Pick<
        Kind<"permission">,
        "type" | "at" | "requestId" | "description" | "outcome"
      > &
        Partial<
          Pick<
            Kind<"permission">,
            "decidedBy" | "decidedAt" | "expiresAt" | "optionKind"
          >
        >
    >
  | Loose<
      Pick<
        Kind<"tool">,
        | "type"
        | "toolCallId"
        | "kind"
        | "title"
        | "status"
        | "startedAt"
        | "finishedAt"
      >
    >;
type RunHistory = {
  id: string;
  status: string;
  startedAt?: string;
  finishedAt?: string;
  runEvents?: TurnEvent[];
};
// Who cancelled a turn with `sessions send --interrupt` (Taube 0.7.0).
export type InterruptedBy = Omit<WireInterruptedBy, "dispatcher"> &
  Partial<Pick<WireInterruptedBy, "dispatcher">>;
// `reason` says why Taube discarded the message, such as interrupt or
// forced_stop. `runId` is the run the monitor read the message from.
type Delivery = Omit<TurnMessage, "reason"> & {
  reason?: string;
  runId?: string;
};

export type Turn = Pick<
  WireTurn,
  | "messageId"
  | "number"
  | "startedAt"
  | "finishedAt"
  | "stopReason"
  | "prompt"
  | "response"
> &
  Partial<Pick<WireTurn, "omittedEvents" | "firstOutputAt">> & {
    runId?: string;
    sourceTurnNumber?: number;
    status: Session["status"];
    interruptedBy?: InterruptedBy;
    events?: TurnEvent[];
  };

// Check the fields read from Taube before normalizeEvents drops additive kinds.
export type UnfilteredTurnEvent =
  | TurnEvent
  | Exclude<WireEvent, { type: TurnEvent["type"] }>;
export type TurnsInput = {
  host?: string;
  sessionId: string;
  available: boolean;
  turns: (Omit<Turn, "events"> & { events?: UnfilteredTurnEvent[] })[];
  runEvents?: UnfilteredTurnEvent[];
  messages?: Delivery[];
};

export type TurnsDeltaInput = { seq: number; host?: string } & (
  | ({ type: "snapshot" } & TurnsInput)
  | {
      type: "turn";
      turn: Pick<
        Turn,
        "number" | "startedAt" | "prompt" | "messageId" | "status"
      >;
    }
  | {
      type: "turn_update";
      turn: number;
      fields: { firstOutputAt?: string | null; omittedEvents?: number };
    }
  | {
      type: "event";
      turn: number | null;
      index: number;
      event: UnfilteredTurnEvent;
    }
  | {
      type: "text";
      turn: number;
      index: number | null;
      at?: string;
      append?: string;
      responseAppend: string;
    }
  | ({ type: "turn_end"; turn: number } & Pick<
      Turn,
      "status" | "finishedAt" | "stopReason" | "interruptedBy"
    >)
  | { type: "message"; message: Delivery }
  | { type: "session"; available: boolean }
);

export type Transcript = { sessionId: string } & (
  | {
      kind: "ready";
      turns: Turn[];
      runs?: RunHistory[];
      runEvents?: TurnEvent[];
      messages?: Delivery[];
      incomplete?: boolean;
    }
  | {
      kind:
        | "loading"
        | "unavailable"
        | "unsupported"
        | "incompatible"
        | "error";
      // Replies the monitor sent while the turns cannot be read.
      messages?: Delivery[];
    }
);

function optionalString(value: unknown) {
  return value == null || typeof value === "string";
}

function isEvent(value: unknown): value is TurnEvent {
  if (!isObject(value)) return false;
  if (value.type === "tool")
    return (
      ["toolCallId", "kind", "title", "status", "startedAt"].every(
        (key) => typeof value[key] === "string",
      ) && optionalString(value.finishedAt)
    );
  if (typeof value.at !== "string") return false;
  if (value.type === "text") return typeof value.text === "string";
  if (value.type === "permission")
    return (
      typeof value.description === "string" &&
      typeof value.outcome === "string" &&
      typeof value.requestId === "string" &&
      ["optionKind", "decidedBy", "decidedAt", "expiresAt"].every((key) =>
        optionalString(value[key]),
      )
    );
  return (
    value.type === "selection" &&
    [value.model, value.effort].every(
      (change) =>
        change === undefined ||
        (isObject(change) &&
          optionalString(change.from) &&
          optionalString(change.to)),
    )
  );
}
// Keep additive journal events (including plan updates) out of the timeline.
function normalizeEvents(
  record: Record<string, unknown>,
  key: "events" | "runEvents",
) {
  const events = record[key];
  if (events === undefined) return true;
  if (!Array.isArray(events)) return false;
  const known: TurnEvent[] = [];
  for (const event of events) {
    if (!isObject(event) || typeof event.type !== "string") return false;
    if (!["tool", "permission", "text", "selection"].includes(event.type))
      continue;
    if (!isEvent(event)) return false;
    known.push(event);
  }
  record[key] = known;
  return true;
}

function isInterruptCaller(value: unknown) {
  return (
    isObject(value) &&
    typeof value.host === "string" &&
    typeof value.conversationId === "string"
  );
}

function isInterruptedBy(value: unknown): value is InterruptedBy {
  return (
    isObject(value) &&
    typeof value.messageId === "string" &&
    typeof value.at === "string" &&
    (value.outcome === "redirected" || value.outcome === "forced_stop") &&
    optionalString(value.dispatcher)
  );
}

// The field is additive. An unreadable value leaves a generic interruption.
function normalizeInterrupt(turn: Record<string, unknown>) {
  const by = turn.interruptedBy;
  if (by === undefined) return true;
  if (!isInterruptedBy(by)) delete turn.interruptedBy;
  else if (!isInterruptCaller(by.caller)) {
    const { caller: _, ...interruption } = by;
    turn.interruptedBy = interruption;
  }
  return true;
}

function isTurn(value: unknown, index: number): value is Turn {
  return (
    isObject(value) &&
    normalizeEvents(value, "events") &&
    normalizeInterrupt(value) &&
    (value.omittedEvents === undefined ||
      (typeof value.omittedEvents === "number" &&
        Number.isSafeInteger(value.omittedEvents) &&
        value.omittedEvents >= 0)) &&
    value.number === index + 1 &&
    (value.messageId === undefined || typeof value.messageId === "string") &&
    typeof value.startedAt === "string" &&
    (value.finishedAt === null || typeof value.finishedAt === "string") &&
    isSessionStatus(value.status) &&
    (value.stopReason === null || typeof value.stopReason === "string") &&
    typeof value.prompt === "string" &&
    typeof value.response === "string"
  );
}

function isDelivery(value: unknown): value is Delivery {
  return (
    isObject(value) &&
    (value.prompt === undefined || typeof value.prompt === "string") &&
    (value.queuedAt === undefined || typeof value.queuedAt === "string") &&
    optionalString(value.reason) &&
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

function parseSnapshot(
  input: unknown,
  sessionId: string,
  host?: string,
): Transcript {
  if (!isObject(input)) throw new Error();
  const value = { ...input };
  if (
    !matchesHost(value.host, host) ||
    value.sessionId !== sessionId ||
    typeof value.available !== "boolean" ||
    !normalizeEvents(value, "runEvents") ||
    !Array.isArray(value.turns) ||
    (value.messages !== undefined &&
      !(Array.isArray(value.messages) && value.messages.every(isDelivery))) ||
    (!value.available && value.turns.length !== 0)
  )
    throw new Error();
  const turns = value.turns.map((turn: unknown, index) => {
    const copy = isObject(turn) ? { ...turn } : turn;
    if (!isTurn(copy, index)) throw new Error();
    return copy;
  });
  return value.available
    ? {
        sessionId,
        kind: "ready",
        turns,
        ...(value.runEvents
          ? { runEvents: value.runEvents as TurnEvent[] }
          : {}),
        ...(value.messages ? { messages: value.messages } : {}),
      }
    : { sessionId, kind: "unavailable" };
}

async function* snapshotLines(stream: ReadableStream<Uint8Array<ArrayBuffer>>) {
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
async function outputPrefix(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let prefix = "";
  for await (const chunk of stream) {
    if (prefix.length < 4096) {
      prefix += decoder.decode(chunk.subarray(0, 4096 - prefix.length), {
        stream: true,
      });
    }
  }
  return prefix;
}

function spawnTurns(argv: string[]) {
  const env = taubeCliEnv();
  return spawnResolvedTaube(resolveTaube(env), argv, {
    env,
  });
}

// Only releases before 0.5.0 (including 0.5.0 prereleases) lack the timeline.
export function predatesTimelineVersion(version: string) {
  return /^v?0\.(?:[0-4]\.(?:0|[1-9]\d*)(?:-[\w.-]+)?|5\.0-[\w.-]+)(?:\+[\w.-]+)?$/.test(
    version,
  );
}

async function predatesTimeline(spawn: typeof spawnTurns, signal: AbortSignal) {
  const child = spawn(["--version"]);
  const stop = () => child.kill("SIGKILL");
  const timeout = setTimeout(stop, 2000);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const [version, , code] = await Promise.all([
      outputPrefix(child.stdout),
      outputPrefix(child.stderr),
      child.exited,
    ]);
    return code === 0 && predatesTimelineVersion(version.trim());
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", stop);
  }
}

async function readSnapshots(
  host: string | undefined,
  stdout: ReadableStream<Uint8Array<ArrayBuffer>>,
  sessionId: string,
  signal: AbortSignal,
  publish: (view: Transcript) => void,
) {
  let received = false;
  let oldCli = false;
  const deltas = createTurnDeltaReader(
    (value) => parseSnapshot(value, sessionId, host),
    host,
  );
  try {
    for await (const line of snapshotLines(stdout)) {
      if (signal.aborted) break;
      if (!line.trim()) continue;
      if (!received && !line.trimStart().startsWith("{") && unsupported(line)) {
        oldCli = true;
        break;
      }
      const record: unknown = JSON.parse(line);
      const snapshot = deltas.read(record);
      if (snapshot === undefined) continue;
      publish(snapshot);
      received = true;
    }
  } catch {
    return { received, invalid: true, oldCli };
  }
  return { received, invalid: false, oldCli };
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
  const diagnostic = outputPrefix(child.stderr).catch(() => "");
  const { received, invalid, oldCli } = await readSnapshots(
    scope.host,
    child.stdout,
    sessionId,
    signal,
    publish,
  );
  if (oldCli || invalid || signal.aborted) stop();
  const [exit, oldDiagnostic] = await Promise.all([
    child.exited,
    diagnostic,
  ]).finally(() => {
    clearTimeout(escalation);
    signal.removeEventListener("abort", stop);
  });
  if (signal.aborted || (exit === 0 && received && !invalid)) return;
  let kind: "incompatible" | "unsupported" | "error" =
    !received && (oldCli || unsupported(oldDiagnostic))
      ? "unsupported"
      : "error";
  if (
    exit !== 0 &&
    /Invalid record in the selected turn journal\./i.test(oldDiagnostic) &&
    (await predatesTimeline(spawn, signal))
  )
    kind = "incompatible";
  if (!signal.aborted) publish({ sessionId, kind });
}

const parserBrief =
  "Find why the catalog parser drops numeric IDs and fix it. Add a regression test.";
const sampleMessages: Record<string, [string, string][]> = {
  "sample-step-0": [["Implement the parser.", "Added input validation."]],
  "sample-step-1": [
    ["Review the diff. Round 1.", "Three findings."],
    ["Report the findings as JSON.", '{"findings":3}'],
  ],
  "sample-step-2": [["Fix the findings.", "Addressed all three."]],
  "sample-step-3": [
    ["Review the diff again. Round 2.", "Checking the parser tests."],
  ],
  "sample-cmp-parser-1": [
    [
      parserBrief,
      "The parser converts IDs with Number(), which loses precision above 2^53. Keep IDs as strings. Added a failing regression test first.",
    ],
  ],
  "sample-cmp-parser-2": [
    [
      parserBrief,
      "Found it: parseRow() calls Number() on the id before the schema check.\n\nWriting a failing test first, then switching the id column to a string.",
    ],
  ],
  "sample-cmp-parser-3": [
    [
      parserBrief,
      "Looking at the catalog schema to see which rows are dropped.",
    ],
  ],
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

// A synthetic caller-mode request that waits for its caller's decision.
function samplePermission(
  session: MonitorSession,
  start: number,
  answer: string,
) {
  if (session.id !== "sample-02") return {};
  const events: TurnEvent[] = [
    {
      type: "permission",
      at: new Date(start + 500).toISOString(),
      requestId: "sample-permission",
      description: "Run bun test in /work/catalog-tests",
      outcome: session.status === "running" ? "pending" : "expired",
      expiresAt: new Date(start + 60_500).toISOString(),
    },
    { type: "text", at: new Date(start + 1000).toISOString(), text: answer },
  ];
  return { events };
}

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
        ...(session.id === "sample-cmp-parser-2"
          ? {
              events: [
                {
                  type: "tool",
                  toolCallId: "parser-test",
                  kind: "execute",
                  title: "bun test test/parser.test.ts",
                  status: "in_progress",
                  startedAt: new Date(start + 1000).toISOString(),
                  finishedAt: null,
                },
              ] satisfies TurnEvent[],
            }
          : {}),
        ...samplePermission(session, start, answer),
        ...(session.id === "sample-01" && index === 0
          ? {
              events: [
                {
                  type: "tool",
                  toolCallId: "lookup",
                  kind: "read",
                  title: "src/catalog.ts",
                  status: "completed",
                  startedAt: new Date(start).toISOString(),
                  finishedAt: new Date(start + 500).toISOString(),
                },
                {
                  type: "tool",
                  toolCallId: "check",
                  kind: "execute",
                  title: "bun test",
                  status: "completed",
                  startedAt: new Date(start + 500).toISOString(),
                  finishedAt: new Date(start + 1000).toISOString(),
                },
                {
                  type: "text",
                  at: new Date(start + 1000).toISOString(),
                  text: answer,
                },
              ] satisfies TurnEvent[],
            }
          : {}),
        response:
          status === "running" && !session.group
            ? answer.split(" ").slice(0, 3).join(" ")
            : answer,
        stopReason: null,
      };
    }),
  };
}

function sampleConversation(
  session: MonitorSession,
  ids: string[],
  sessions: readonly MonitorSession[],
) {
  if (!session.workflow || ids.length < 2) return sampleTranscript(session);
  const views = new Map(
    sessions
      .filter((s) => ids.includes(s.id))
      .map((s) => [s.id, sampleTranscript(s)]),
  );
  return combinedTranscript(session.id, ids, views, false, sessions);
}
function combinedTranscript(
  sessionId: string,
  ids: string[],
  snapshots: ReadonlyMap<string, Transcript>,
  missingAncestor: boolean,
  sessions: readonly MonitorSession[],
): Transcript {
  const turns: Turn[] = [];
  const messages: Delivery[] = [];
  const runs: RunHistory[] = [];
  let ready = false;
  let incomplete = missingAncestor;
  function appendSnapshot(
    id: string,
    snapshot: Extract<Transcript, { kind: "ready" }>,
  ) {
    const run = sessions.find((session) => session.id === id);
    if (run)
      runs.push({
        id,
        status: run.status,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        runEvents: snapshot.runEvents,
      });

    const offset = turns.length;
    for (const turn of snapshot.turns)
      turns.push({
        ...turn,
        runId: id,
        sourceTurnNumber: turn.sourceTurnNumber ?? turn.number,
        number: offset + turn.number,
      });
    for (const message of snapshot.messages ?? [])
      messages.push({
        ...message,
        runId: id,
        turnNumber:
          message.turnNumber === null ? null : offset + message.turnNumber,
      });
  }

  for (const id of ids) {
    const snapshot = snapshots.get(id);
    if (snapshot?.kind !== "ready") {
      incomplete ||= snapshot !== undefined;
      continue;
    }
    ready = true;
    appendSnapshot(id, snapshot);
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
    runs,
    ...(messages.length ? { messages } : {}),
    ...(incomplete ? { incomplete: true } : {}),
  };
}

export function createTurnReader(
  scope: WatchScope | { kind: "demo" },
  redraw: () => void,
  spawn = spawnTurns,
  live = true,
) {
  let view: Transcript | undefined;
  let controller: AbortController | undefined;
  let job = Promise.resolve();
  let selected: MonitorSession | undefined;
  let knownSessions: readonly MonitorSession[] | undefined;
  let conversation: ReturnType<typeof inspectedRuns> | undefined;
  function canReuseView(
    session: MonitorSession | undefined,
    next: typeof conversation,
  ) {
    return (
      view?.sessionId === session?.id &&
      conversation?.incomplete === next?.incomplete &&
      conversation?.ids.length === next?.ids.length &&
      next?.ids.every((id, i) => conversation?.ids[i] === id)
    );
  }

  function refreshRunStatus(sessions: readonly MonitorSession[] | undefined) {
    if (view?.kind !== "ready" || !view.runs || !sessions) return;
    const previous = view.runs;
    const runs = previous.map((run) => {
      const latest = sessions.find((s) => s.id === run.id);
      return latest &&
        (run.status !== latest.status || run.finishedAt !== latest.finishedAt)
        ? { ...run, status: latest.status, finishedAt: latest.finishedAt }
        : run;
    });
    if (runs.some((run, i) => run !== previous[i])) view = { ...view, runs };
  }

  function inspect(
    session: MonitorSession | undefined,
    sessions?: readonly MonitorSession[],
  ) {
    if (session === selected && sessions === knownSessions) return;
    selected = session;
    knownSessions = sessions;
    const next = session && inspectedRuns(session, sessions ?? []);
    if (scope.kind !== "demo" && canReuseView(session, next)) {
      refreshRunStatus(sessions);
      return;
    }
    conversation = next;
    controller?.abort();
    controller = undefined;
    view = undefined;
    if (!session || !next) return;
    if (scope.kind === "demo") {
      view = sampleConversation(session, next.ids, sessions ?? [session]);
      redraw();
      return;
    }
    const sessionId = session.id;
    const records = new Map(
      (sessions ?? [session]).map((run) => [run.id, run]),
    );
    const current = new AbortController();
    controller = current;
    view = { sessionId, kind: "loading" };
    const snapshots = new Map<string, Transcript>();
    const publish = (snapshot: Transcript) => {
      if (current.signal.aborted) return;
      snapshots.set(snapshot.sessionId, snapshot);
      if (snapshot.sessionId !== next.ids[next.ids.length - 1]) return;
      view =
        snapshot.kind !== "ready" || (next.ids.length === 1 && !next.incomplete)
          ? snapshot
          : combinedTranscript(
              sessionId,
              next.ids,
              snapshots,
              next.incomplete,
              knownSessions ?? [session],
            );
      redraw();
    };
    // A replacement may start only after the previous child has exited.
    job = job.then(async () => {
      for (const [index, id] of next.ids.entries()) {
        if (current.signal.aborted) return;
        try {
          await watchTurns(
            {
              ...scope,
              host: session.host,
              masterGeneration: session.masterGeneration,
            },
            records.get(id)?.rawId ?? id,
            current.signal,
            (snapshot) => publish({ ...snapshot, sessionId: id }),
            spawn,
            live && index === next.ids.length - 1,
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

// Wait for retired children to exit before assigning their screen space to new readers.
export function createGroupReaders(
  scope: WatchScope | { kind: "demo" },
  redraw: () => void,
  spawn = spawnTurns,
) {
  const active = new Map<
    string,
    { reader: ReturnType<typeof createTurnReader>; live: boolean }
  >();
  let retiring = Promise.resolve();
  let generation = 0;
  async function sync(
    wanted: MemberReader[],
    sessions: readonly MonitorSession[],
  ) {
    const current = ++generation;
    const pending = [];
    for (const [id, entry] of active) {
      if (wanted.some((w) => w.session.id === id && w.live === entry.live))
        continue;
      pending.push(entry.reader.close());
      active.delete(id);
    }
    if (pending.length)
      retiring = Promise.all([retiring, ...pending]).then(() => {});
    await retiring;
    if (current !== generation) return;
    for (const { session, live } of wanted) {
      let entry = active.get(session.id);
      if (!entry) {
        entry = { reader: createTurnReader(scope, redraw, spawn, live), live };
        active.set(session.id, entry);
      }
      entry.reader.inspect(session, sessions);
    }
  }
  return {
    sync,
    views() {
      const views = new Map<string, Transcript>();
      for (const [id, { reader }] of active)
        if (reader.view) views.set(id, reader.view);
      return views;
    },
  };
}
