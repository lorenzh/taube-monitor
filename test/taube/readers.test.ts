// The same unknown values go through both readers of Taube's output: the
// monitor's (src/events.ts, src/turns.ts) and the Claude Code plugin's
// (plugins/taube-monitor/hooks/reader.ts). Each case is shown or skipped,
// never thrown (#137). Reverting the fix of PR #43, #47 or #63 fails here.
import { describe, expect, test } from "bun:test";
import { Readable } from "node:stream";
import { sessionStatuses } from "@losoft/taube/contract";
import { reader } from "../../plugins/taube-monitor/hooks/reader";
import { readEvents } from "../../src/events.ts";
import type { Session } from "../../src/state/session.ts";
import { createTurnReader, type Transcript } from "../../src/turns.ts";

// Every contract status (queued included) and statuses of a future Taube.
const statuses = [...sessionStatuses, "paused", "waiting for review"];

const sessionRecord = (status: string) => ({
  id: "sample-1",
  target: "sample",
  status,
});

async function monitorSessions(lines: unknown[]) {
  const input = Readable.from(
    lines.map((line) => Buffer.from(`${JSON.stringify(line)}\n`)),
  );
  const rows: Session[] = [];
  // Skip mode is what the live monitor uses (src/monitor.ts); report mode
  // rejects unknown watch types by design.
  for await (const event of readEvents(input, (s) => s, {
    unknownTypes: "skip",
  }))
    rows.push(
      ...(event.type === "snapshot" ? event.sessions : [event.session]),
    );
  return rows;
}

async function monitorTurns(turns: unknown[]) {
  const data = JSON.stringify({
    sessionId: "sample-1",
    available: true,
    turns,
  });
  let transcript: Transcript | undefined;
  const turnReader = createTurnReader(
    { kind: "mine" },
    () => {
      transcript = turnReader.view;
    },
    () =>
      Bun.spawn(
        [process.execPath, "-e", `console.log(${JSON.stringify(data)})`],
        { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
      ),
    false,
  );
  try {
    turnReader.inspect({
      id: "sample-1",
      acpSessionId: "acp-1",
      target: "sample",
      status: "completed",
    });
    const end = Date.now() + 3000;
    while (transcript?.kind !== "ready" && transcript?.kind !== "error") {
      if (Date.now() >= end) throw new Error("Timed out waiting for turns.");
      await Bun.sleep(5);
    }
    return transcript.kind === "ready" ? transcript.turns : undefined;
  } finally {
    await turnReader.close();
  }
}

function result(stdout: string) {
  return {
    exitCode: 0,
    stdout,
    stderr: "",
    isStdoutTruncated: false,
    isStderrTruncated: false,
  };
}

function pluginReader(sessions: unknown[], turns: unknown) {
  return reader(
    {
      session: {
        id: async () => "synthetic",
        cwd: async () => "/sample/project",
      },
      env: { get: async () => undefined },
      process: {
        run: async (argv) =>
          result(JSON.stringify(argv[2] === "list" ? { sessions } : turns)),
      },
    },
    "linux",
  );
}

async function pluginSessions(records: Record<string, unknown>[]) {
  const monitor = await pluginReader(
    records.map((record) => ({ ...record, dispatcher: "claude:synthetic" })),
    undefined,
  );
  return (await monitor?.sessions())?.rows;
}

async function pluginTurns(turns: unknown[]) {
  const monitor = await pluginReader(
    [{ ...sessionRecord("running"), dispatcher: "claude:synthetic" }],
    { sessionId: "sample-1", available: true, turns },
  );
  return monitor?.turns("sample-1");
}

const turnRecord = (status: string, number = 1) => ({
  number,
  startedAt: "2026-01-01T10:00:00.000Z",
  finishedAt: null,
  status,
  stopReason: null,
  prompt: "Sample prompt",
  response: "Sample answer",
});

const at = "2026-01-01T10:00:00.000Z";
const text = (value: string) => ({ type: "text" as const, at, text: value });
const question = {
  type: "question_asked",
  at,
  questionId: "q",
  prompt: "Continue?",
};
const answer = {
  type: "question_answered",
  at,
  questionId: "q",
  answer: "Yes",
};
const progress = { type: "progress", at, message: "Checking fixtures" };
const future = { type: "future_event", detail: "No timestamp required" };
const opening = {
  sessionId: "sample-1",
  available: true,
  runEvents: [text("Preparing"), future, progress],
  turns: [
    {
      ...turnRecord("running"),
      response: "Working",
      events: [text("Working"), question],
    },
  ],
};
const final = {
  ...opening,
  runEvents: [...opening.runEvents, text("Ready")],
  turns: [
    {
      ...opening.turns[0],
      status: "completed",
      finishedAt: at,
      stopReason: "end_turn",
      response: "Working\n\nFinal reply",
      events: [...opening.turns[0].events, answer, future, text("Final reply")],
    },
  ],
};

const lifecycleFixture = {
  snapshots: [opening, final],
  deltas: [
    { ...opening, type: "snapshot" },
    { type: "event", turn: null, index: 3, event: text("Ready") },
    { type: "event", turn: 1, index: 2, event: answer },
    { type: "event", turn: 1, index: 3, event: future },
    { type: "future_delta" },
    {
      type: "text",
      turn: 1,
      index: 4,
      at,
      append: "Final ",
      responseAppend: "\n\nFinal ",
    },
    {
      type: "text",
      turn: 1,
      index: 4,
      append: "reply",
      responseAppend: "reply",
    },
    {
      type: "turn_end",
      turn: 1,
      status: "completed",
      finishedAt: at,
      stopReason: "end_turn",
      finalResponse: "Final reply",
    },
  ].map((record, seq) => ({ ...record, seq })),
};

test.each(Object.entries(lifecycleFixture))(
  "turn reader keeps known events after additive lifecycle records in %s",
  async (_format, records) => {
    const data = records.map((record) => JSON.stringify(record)).join("\n");
    const views: (Transcript | undefined)[] = [];
    const turnReader = createTurnReader(
      { kind: "mine" },
      () => views.push(turnReader.view),
      () =>
        Bun.spawn(
          [
            process.execPath,
            "-e",
            `process.stdout.write(${JSON.stringify(data)})`,
          ],
          { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
        ),
    );
    try {
      turnReader.inspect({
        ...sessionRecord("running"),
        acpSessionId: "sample-acp",
      });
      const end = Date.now() + 3000;
      while (true) {
        const view = turnReader.view;
        if (view?.kind === "ready" && view.turns[0]?.status === "completed")
          break;
        if (view?.kind === "error" || Date.now() >= end)
          throw new Error(`Turns fixture ended in ${view?.kind}`);
        await Bun.sleep(5);
      }
      expect(views[0]).toEqual({
        kind: "ready",
        sessionId: opening.sessionId,
        runEvents: [text("Preparing")],
        turns: [{ ...opening.turns[0], events: [text("Working")] }],
      });
      expect(turnReader.view).toEqual({
        kind: "ready",
        sessionId: final.sessionId,
        runEvents: [text("Preparing"), text("Ready")],
        turns: [
          { ...final.turns[0], events: [text("Working"), text("Final reply")] },
        ],
      });
    } finally {
      await turnReader.close();
    }
  },
);

describe("unknown status", () => {
  test.each(statuses)(
    "sessions with status %p are shown by both readers",
    async (status) => {
      const rows = await monitorSessions([
        { type: "snapshot", sessions: [sessionRecord(status)] },
        { type: "status", session: sessionRecord(status) },
      ]);
      expect(rows.map((row) => row.status)).toEqual([status, status]);
      expect(
        (await pluginSessions([sessionRecord(status)]))?.map((r) => r.status),
      ).toEqual([status]);
    },
  );

  test.each(statuses)(
    "turns with status %p are shown by both readers, beside known turns",
    async (status) => {
      const turns = [turnRecord("completed"), turnRecord(status, 2)];
      expect((await monitorTurns(turns))?.map((t) => t.status)).toEqual([
        "completed",
        status,
      ]);
      expect((await pluginTurns(turns))?.map((t) => t.status)).toEqual([
        "completed",
        status,
      ]);
    },
  );
});

describe("unknown event type", () => {
  test.each(["heartbeat", "future-event"])(
    "the monitor skips watch lines of type %p and keeps reading",
    async (type) => {
      const rows = await monitorSessions([
        { type: "snapshot", sessions: [sessionRecord("running")] },
        { type, session: sessionRecord("failed"), extra: [1, 2] },
        { type: "status", session: sessionRecord("completed") },
      ]);
      expect(rows.map((row) => row.status)).toEqual(["running", "completed"]);
    },
  );
  // The plugin reads session and turn JSON, not watch events (#137).
});

describe("missing optional field", () => {
  test("sessions without optional fields are shown by both readers", async () => {
    const record = sessionRecord("running");
    expect(
      await monitorSessions([{ type: "snapshot", sessions: [record] }]),
    ).toEqual([record]);
    expect(await pluginSessions([record])).toEqual([
      {
        id: "sample-1",
        alias: "",
        status: "running",
        target: "sample",
        cwd: "",
        model: "",
      },
    ]);
  });

  test("turns without optional fields are shown by both readers", async () => {
    // No messageId, events, omittedEvents, firstOutputAt or interruptedBy.
    const turns = [turnRecord("running")];
    expect((await monitorTurns(turns))?.map((t) => t.number)).toEqual([1]);
    expect((await pluginTurns(turns))?.map((t) => t.number)).toEqual([1]);
  });

  test("a turn that is no record or lacks a required field is refused, not thrown", async () => {
    expect(await monitorTurns([null])).toBeUndefined();
    expect(await pluginTurns([null])).toBeUndefined();
    const { prompt: _, ...incomplete } = turnRecord("completed");
    expect(await monitorTurns([incomplete])).toBeUndefined();
    expect(await pluginTurns([incomplete])).toBeUndefined();
  });
});
