import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDashboard } from "../src/dashboard.ts";
import { applyEvent, readEvents } from "../src/events.ts";
import { monitorKey, projectSession, watchArgs } from "../src/monitor.ts";

const configHome = mkdtempSync(join(tmpdir(), "taube-monitor-"));
afterAll(() => rmSync(configHome, { recursive: true, force: true }));

function cli(...args: string[]) {
  return Bun.spawnSync([process.execPath, "src/cli.ts", "--monitor", ...args], {
    cwd: `${import.meta.dir}/..`,
    env: { ...process.env, XDG_CONFIG_HOME: configHome },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("monitor help works without a terminal", () => {
  const result = cli("--help");
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain(
    "--dispatcher ID | --mine | --demo",
  );
  expect(result.stderr.toString()).toBe("");
});

test("valid monitor scopes require a terminal before opening a source", () => {
  for (const args of [[], ["--mine"], ["--dispatcher", "sample"], ["--demo"]]) {
    const result = cli(...args);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toBe("");
    expect(result.stderr.toString()).toBe(
      "Monitor requires a terminal on stdin and stdout.\n",
    );
  }
});

test("rejects conflicting scopes and missing dispatcher IDs without echoing arguments", () => {
  for (const args of [
    ["--demo", "--mine"],
    ["--dispatcher"],
    ["--dispatcher", "--mine"],
    ["--dispatcher", "   "],
    ["--unknown", "synthetic-private"],
  ]) {
    const result = cli(...args);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toBe("");
    expect(result.stderr.toString()).toBe(
      "Usage: taube-monitor --monitor [--dispatcher ID | --mine | --demo] [--preset NAME]\n",
    );
  }
});

test("passes each watch scope as argv", () => {
  const command = ["sessions", "watch"];
  expect(watchArgs({ kind: "all" })).toEqual([...command, "--all"]);
  expect(watchArgs({ kind: "mine" })).toEqual([...command, "--mine"]);
  expect(
    watchArgs({ kind: "dispatcher", id: "worker with spaces & marks" }),
  ).toEqual([...command, "--dispatcher", "worker with spaces & marks"]);
});

test("monitor projects confirmed fields, replaces snapshots, and updates by ID", async () => {
  const core = { id: "sample-01", target: "codex", status: "running" } as const;
  const startedAt = "2026-01-01T10:00:00Z";
  const finishedAt = "2026-01-01T10:01:00Z";
  const record = {
    ...core,
    requestId: "sample-request",
    dispatcher: "sample-dispatcher",
    caller: {
      host: "claude",
      conversationId: "sample-chat",
      source: "detected",
    },
    startedAt,
    finishedAt: null,
    exitCode: null,
    cwd: "/work/cat\u001b[31malog\u001b[0m/parser-01",
    acpSessionId: "sample-acp",
    dispatcherProject: "/demo/catalog-tools",
    dispatcherCwd: "/demo/catalog-tools/src",
    selection: {
      requested: { model: "requested-model", effort: "medium" },
      confirmed: { model: "confirmed-modél", effort: null },
    },
  };
  const chunks = [
    { type: "status", session: { ...core, id: "discarded" } },
    { type: "snapshot", sessions: [record] },
    {
      type: "status",
      session: {
        ...record,
        status: "completed",
        finishedAt,
        exitCode: 0,
        selection: { confirmed: { model: null, effort: "\u202ehigh" } },
      },
    },
  ];
  async function* input() {
    // Split all lines and the confirmed model's multibyte character.
    for (const byte of Buffer.from(
      chunks.map((event) => JSON.stringify(event)).join("\n"),
    )) {
      yield Uint8Array.of(byte);
    }
  }

  const sessions = new Map<string, ReturnType<typeof projectSession>>();
  for await (const event of readEvents(input(), projectSession)) {
    applyEvent(sessions, event);
    if (event.type === "snapshot") {
      expect([...sessions.values()]).toStrictEqual([
        {
          ...core,
          acpSessionId: "sample-acp",
          dispatcherProject: "/demo/catalog-tools",
          dispatcherCwd: "/demo/catalog-tools/src",
          requestId: "sample-request",
          dispatcher: "sample-dispatcher",
          caller: {
            host: "claude",
            conversationId: "sample-chat",
            source: "detected",
          },
          cwd: "/work/catalog/parser-01",
          startedAt,
          model: "confirmed-modél",
        },
      ]);
    }
  }
  expect([...sessions.values()]).toStrictEqual([
    {
      ...core,
      acpSessionId: "sample-acp",
      dispatcherProject: "/demo/catalog-tools",
      dispatcherCwd: "/demo/catalog-tools/src",
      status: "completed",
      requestId: "sample-request",
      dispatcher: "sample-dispatcher",
      caller: {
        host: "claude",
        conversationId: "sample-chat",
        source: "detected",
      },
      cwd: "/work/catalog/parser-01",
      startedAt,
      finishedAt,
      exitCode: 0,
      effort: "high",
    },
  ]);
  expect(
    projectSession(core, {
      dispatcher: "claude:sample-chat",
      caller: { source: "unknown", host: null, conversationId: null },
    }).caller,
  ).toEqual({ source: "unknown" });
});

test("projects reported models and confirmed selections without treating requests as active", () => {
  const session = {
    id: "sample-01",
    target: "codex",
    status: "running",
  } as const;
  const selection = {
    requested: { model: "requested-model", effort: "max" },
    confirmed: { model: "selected-model", effort: "high" },
  };
  expect(
    projectSession(session, {
      selection,
      reportedModel: " \x1b[31mreported-model\x1b[0m\u202e ",
      reportedEffort: "other",
    }),
  ).toEqual({
    ...session,
    model: "reported-model",
    confirmedModel: "selected-model",
    effort: "high",
  });
  for (const reportedModel of [
    undefined,
    null,
    42,
    {},
    " \u200b ",
    "\x1b[2J",
    " selected-model ",
  ])
    expect(projectSession(session, { selection, reportedModel })).toEqual({
      ...session,
      model: "selected-model",
      effort: "high",
    });
  expect(projectSession(session, { reportedModel: "reported-model" })).toEqual({
    ...session,
    model: "reported-model",
  });
  for (const record of [
    {},
    { model: "legacy-request", effort: "legacy-effort", selection: null },
    { selection: { requested: selection.requested, confirmed: null } },
    { selection: { confirmed: { model: null, effort: "\u202e" } } },
  ])
    expect(projectSession(session, record)).toEqual(session);
});

test("refreshes model and effort in open details and the list from successive watch snapshots", async () => {
  const original = {
    id: "sample-first",
    acpSessionId: "sample-acp",
    target: "codex",
    status: "completed",
    selection: { confirmed: { model: "first-model", effort: "medium" } },
  };
  const resumed = {
    id: "sample-resumed",
    resumedFromSessionId: original.id,
    acpSessionId: original.acpSessionId,
    target: original.target,
    status: "running",
    selection: {
      requested: { model: "requested-model", effort: "max" },
      confirmed: { model: "new-model", effort: "high" },
    },
  };
  const snapshots = [
    [original],
    [original, resumed],
    [original, { ...resumed, reportedModel: "actual-model" }],
    [original, { ...resumed, selection: undefined }],
  ];
  async function* input() {
    for (const sessions of snapshots)
      yield Buffer.from(`${JSON.stringify({ type: "snapshot", sessions })}\n`);
  }
  const events = readEvents(input(), projectSession);
  const sessions = new Map<string, ReturnType<typeof projectSession>>();
  const dashboard = createDashboard();
  async function advance() {
    const { value } = await events.next();
    if (!value) throw new Error("Missing synthetic snapshot");
    applyEvent(sessions, value);
    return draw();
  }
  const draw = () =>
    Bun.stripANSI(dashboard.render([...sessions.values()], "Test", 170, 35, 0));

  expect(await advance()).toMatch(/first-model +medium/);
  dashboard.key("right");
  expect(draw()).toMatch(/Model +first-model/);
  const updated = await advance();
  expect(dashboard.inspectedSessionId()).toBe(resumed.id);
  expect(updated).toMatch(/Model +new-model/);
  expect(updated).toMatch(/Effort +high/);
  expect(updated).not.toMatch(/first-model|requested-model|Confirmed /);
  const reported = await advance();
  expect(reported).toMatch(/Model +actual-model/);
  expect(reported).toMatch(/Effort +high/);
  expect(reported).toMatch(/Confirmed new-model/);
  dashboard.key("left");
  expect(draw()).toMatch(/actual-model +high/);
  const unknown = await advance();
  expect(unknown).toMatch(/running +— +—/);
  expect(unknown).not.toMatch(/first-model|actual-model|medium|high/);
});

test("deduplicates replayed Taube records while keeping shared ACP IDs on separate targets", async () => {
  const first = {
    id: "local-1",
    target: "codex",
    status: "running" as const,
    requestId: "review-parser",
    acpSessionId: "shared-acp",
  };
  const second = { ...first, id: "local-2", target: "claude" };
  const completed = { ...first, status: "completed" as const };
  const events = [
    { type: "snapshot", sessions: [first, second, first] },
    { type: "status", session: completed },
    { type: "status", session: completed },
  ];
  async function* input() {
    for (const event of events) yield Buffer.from(`${JSON.stringify(event)}\n`);
  }
  const sessions = new Map<string, ReturnType<typeof projectSession>>();
  for await (const event of readEvents(input(), projectSession)) {
    applyEvent(sessions, event);
    expect(sessions.size).toBe(2);
  }
  expect(sessions.get(first.id)).toEqual(completed);
  expect(sessions.get(second.id)).toEqual(second);
});

test("search receives printable input without invoking monitor shortcuts", () => {
  for (const text of ["q", "f", "h", "d", "c", "m", "/", "?", " ", "é", "🌱"]) {
    expect(monitorKey(text, { name: text }, true)).toBe(`text:${text}`);
  }
  for (const name of ["f", "h", "d", "c", "m", "up", "down", "j", "k"]) {
    expect(
      monitorKey(name.length === 1 ? name : undefined, { name }, false),
    ).toBe(name === "j" ? "down" : name === "k" ? "up" : name);
  }
  expect(monitorKey("/", {}, false)).toBe("/");
  expect(monitorKey("q", { name: "q" }, false)).toBe("quit");
});

test("search maps editing keys and always allows Ctrl-C to quit", () => {
  expect(monitorKey("\r", { name: "return" }, true)).toBe("enter");
  expect(monitorKey("\n", { name: "enter" }, true)).toBe("enter");
  expect(monitorKey("\u007f", { name: "backspace" }, true)).toBe("backspace");
  expect(monitorKey(undefined, { name: "escape", meta: true }, true)).toBe(
    "escape",
  );
  expect(monitorKey("\x03", { name: "c", ctrl: true }, true)).toBe("interrupt");
  expect(monitorKey("\x03", { name: "c", ctrl: true }, false)).toBe(
    "interrupt",
  );
  expect(monitorKey("\t", { name: "tab" }, true)).toBeUndefined();
  expect(monitorKey(undefined, { name: "up" }, true)).toBeUndefined();
});

test("reads only canonical activity timestamps from raw records", () => {
  const session = { id: "sample-session", target: "test", status: "running" };
  const valid = "2026-01-01T10:00:00.123Z";
  expect(
    projectSession(session, { lastActivityAt: valid }).lastActivityAt,
  ).toBe(valid);
  for (const lastActivityAt of [
    undefined,
    null,
    123,
    "invalid",
    "2026-01-01T10:00:00Z",
    "2026-01-01T10:00:00.123+00:00",
    "2026-02-30T10:00:00.123Z",
    `${valid}\n`,
    `\u001b[0m${valid}`,
  ]) {
    expect(projectSession(session, { lastActivityAt })).toEqual(session);
  }
});

test("refreshes quiet status from watch activity and keeps it across snapshots", async () => {
  const now = Date.parse("2026-01-01T10:07:00.000Z");
  const session = { id: "sample-session", target: "test", status: "running" };
  const old = { ...session, lastActivityAt: "2026-01-01T10:00:00.000Z" };
  const current = { ...session, lastActivityAt: "2026-01-01T10:06:59.000Z" };
  const future = { ...session, lastActivityAt: "2026-01-01T11:00:00.000Z" };
  async function* input() {
    for (const event of [
      { type: "snapshot", sessions: [old] },
      { type: "snapshot", sessions: [old] },
      { type: "status", session: current },
      { type: "status", session: future },
      { type: "snapshot", sessions: [session] },
    ])
      yield Buffer.from(`${JSON.stringify(event)}\n`);
  }
  const sessions = new Map<string, ReturnType<typeof projectSession>>();
  const dashboard = createDashboard();
  const frames = [];
  for await (const event of readEvents(input(), projectSession)) {
    applyEvent(sessions, event);
    frames.push(
      Bun.stripANSI(
        dashboard.render([...sessions.values()], "Test", 130, 20, now),
      ),
    );
  }
  expect(frames).toHaveLength(5);
  expect(frames[0]).toContain("quiet 7m");
  expect(frames[1]).toContain("quiet 7m");
  for (const frame of frames.slice(2)) expect(frame).not.toContain("quiet");
});

test("projects reported context occupancy and preserves unknown or zero usage", () => {
  const session = {
    id: "sample-session",
    target: "test",
    status: "running",
  } as const;
  expect(
    projectSession(session, { contextWindow: { used: 0, size: 2048 } })
      .contextWindow,
  ).toEqual({ used: 0, size: 2048 });
  for (const contextWindow of [
    undefined,
    null,
    {},
    { used: 3, size: 0 },
    { used: -1, size: 10 },
    { used: 0.1, size: 100 },
    { used: Number.MAX_SAFE_INTEGER + 1, size: 100 },
    { used: 0, size: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    expect(
      projectSession(session, { contextWindow }).contextWindow,
    ).toBeUndefined();
  }
});

test("validates cost independently for each context snapshot", () => {
  const session = { id: "sample-cost", target: "test", status: "running" };
  const snapshot = (cost: unknown, used = 10) =>
    projectSession(session, { contextWindow: { used, size: 100, cost } })
      .contextWindow;
  for (const cost of [
    { amount: 0.421, currency: "USD" },
    { amount: 0, currency: "Crédits_1.-" },
    { amount: 1, currency: "x".repeat(16) },
  ]) {
    expect(snapshot(cost)).toEqual({ used: 10, size: 100, cost });
  }
  for (const cost of [
    undefined,
    null,
    [],
    {},
    ...[-1, NaN, Infinity, -Infinity, "1"].map((amount) => ({
      amount,
      currency: "USD",
    })),
    ...[
      "",
      " ",
      " USD",
      "USD ",
      "USD\n",
      "US\x1bD",
      "US$",
      "x".repeat(17),
      3,
    ].map((currency) => ({ amount: 1, currency })),
  ]) {
    expect(snapshot(cost)).toEqual({ used: 10, size: 100 });
  }
  expect(snapshot({ amount: 1, currency: "USD" }, -1)).toBeUndefined();
});
