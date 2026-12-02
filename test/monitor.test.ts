import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyEvent, readEvents } from "../src/events.ts";
import { monitorKey, projectSession, watchCommand } from "../src/monitor.ts";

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
      "Usage: bun run monitor [--dispatcher ID | --mine | --demo] [--preset NAME]\n",
    );
  }
});

test("passes each watch scope as argv", () => {
  const command = ["taube", "sessions", "watch"];
  expect(watchCommand({ kind: "all" })).toEqual([...command, "--all"]);
  expect(watchCommand({ kind: "mine" })).toEqual([...command, "--mine"]);
  expect(
    watchCommand({ kind: "dispatcher", id: "worker with spaces & marks" }),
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

test("deduplicates replayed Taube records while keeping shared ACP IDs on separate targets", async () => {
  const first = {
    id: "local-1",
    target: "codex",
    status: "running",
    requestId: "review-parser",
    acpSessionId: "shared-acp",
  };
  const second = { ...first, id: "local-2", target: "claude" };
  const completed = { ...first, status: "completed" };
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
  ]) {
    expect(
      projectSession(session, { contextWindow }).contextWindow,
    ).toBeUndefined();
  }
});
