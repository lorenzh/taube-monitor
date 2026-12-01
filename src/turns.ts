import type { MonitorSession } from "./dashboard.ts";
import { isObject, type Session, statuses } from "./events.ts";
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
  | { kind: "ready"; turns: Turn[]; messages?: Delivery[] }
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
  return Bun.spawn(argv, {
    env: taubeCliEnv(),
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
) {
  if (!sessionId || sessionId.startsWith("-") || sessionId.includes("\0"))
    throw new Error();
  const child = spawn([
    "taube",
    "sessions",
    "turns",
    sessionId,
    "--watch",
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

export function createTurnReader(
  scope: WatchScope | { kind: "demo" },
  redraw: () => void,
  spawn = spawnTurns,
) {
  let view: Transcript | undefined;
  let demoSession: MonitorSession | undefined;
  let controller: AbortController | undefined;
  let job = Promise.resolve();
  function inspect(session: MonitorSession | undefined) {
    if (
      view?.sessionId === session?.id &&
      (scope.kind !== "demo" || session === demoSession)
    )
      return;
    controller?.abort();
    controller = undefined;
    view = undefined;
    demoSession = undefined;
    if (!session) return;
    if (scope.kind === "demo") {
      demoSession = session;
      view = sampleTranscript(session);
      redraw();
      return;
    }
    const sessionId = session.id;
    const current = new AbortController();
    controller = current;
    view = { sessionId, kind: "loading" };
    function publish(next: Transcript) {
      if (current.signal.aborted) return;
      view = next;
      redraw();
    }
    // A replacement may start only after the previous child has exited.
    job = job.then(async () => {
      if (current.signal.aborted) return;
      try {
        await watchTurns(scope, sessionId, current.signal, publish, spawn);
      } catch {
        publish({ sessionId, kind: "error" });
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
