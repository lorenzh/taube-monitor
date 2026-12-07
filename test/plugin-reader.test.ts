import { expect, test } from "bun:test";
import {
  CustomHomeUnsupported,
  reader,
} from "../plugins/taube-monitor/hooks/reader";

function result(stdout: string, exitCode = 0, stderr = "") {
  return {
    exitCode,
    stdout,
    stderr,
    isStdoutTruncated: false,
    isStderrTruncated: false,
  };
}

test("plugin lists unknown session statuses and skips invalid IDs", async () => {
  const sessions = [
    { id: "running-session", status: "running" },
    { id: "queued-session", status: "queued" },
    { id: "completed-session", status: "completed" },
    { id: "invalid/session", status: "running" },
  ].map((session) => ({ ...session, dispatcher: "claude:synthetic" }));
  const monitor = await reader(
    {
      session: {
        id: async () => "synthetic",
        cwd: async () => "/sample/project",
      },
      env: { get: async () => undefined },
      process: {
        run: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({ sessions }),
          stderr: "",
          isStdoutTruncated: false,
          isStderrTruncated: false,
        }),
      },
    },
    "linux",
  );
  const overview = await monitor?.sessions();
  expect(overview).toMatchObject({ total: 3, running: 1 });
  expect(overview?.rows.map(({ id, status }) => ({ id, status }))).toEqual([
    { id: "running-session", status: "running" },
    { id: "queued-session", status: "queued" },
    { id: "completed-session", status: "completed" },
  ]);
});

test.each([
  ["C:\\store\\..\\taube", "D:\\work", "C:\\taube", true],
  ["\\taube", "C:\\work", "C:\\taube", true],
  ["c:..\\taube", "C:\\work", "c:\\taube", true],
  [
    "\\\\server\\share\\store\\..\\taube",
    "C:\\work",
    "\\\\server\\share\\taube",
    true,
  ],
  ["D:taube", "C:\\work", "D:\\taube", false],
] as const)(
  "checks the configured Windows home %s",
  async (home, cwd, reported, supported) => {
    const calls: string[][] = [];
    const monitor = await reader(
      {
        session: { id: async () => "-synthetic", cwd: async () => cwd },
        env: {
          get: async (name) =>
            name === "LOSOFT_TAUBE_HOME" ? home : undefined,
        },
        process: {
          run: async (argv, options) => {
            expect(options).toEqual({
              env: { LOSOFT_TAUBE_HOME: home },
              timeoutMs: 2000,
              cwd,
            });
            calls.push([...argv]);
            if (argv[1] === "--version") return result("0.1.8\r\n");
            if (argv[1] === "--print-home") return result(`${reported}\r\n`);
            return result('{"sessions":[]}');
          },
        },
      },
      "windows",
    );
    const reads = monitor?.sessions();
    if (supported) {
      expect(await reads).toEqual({
        rows: [],
        total: 0,
        running: 0,
        legacy: false,
      });
      expect(calls.at(-1)).toEqual([
        "taube",
        "sessions",
        "list",
        "--caller-harness",
        "claude",
        "--caller-session-id=-synthetic",
      ]);
    } else {
      await expect(reads).rejects.toBeInstanceOf(CustomHomeUnsupported);
    }
    expect(calls.map((argv) => argv[1])).toEqual(
      supported
        ? ["--version", "--print-home", "sessions"]
        : ["--version", "--print-home"],
    );
  },
);

test("legacy reads keep exact dispatcher scope and validate the last five turns", async () => {
  const dispatcher = "claude:synthetic";
  const sessions = Array.from({ length: 34 }, (_, index) => ({
    id: `session-${index}`,
    status: index === 0 ? "running" : "completed",
    requestId: "Synthetic request",
    dispatcher,
  }));
  const unscoped = {
    id: "unscoped",
    dispatcher,
    status: "running",
    caller: null,
  };
  const turns = Array.from({ length: 7 }, (_, index) => ({
    number: index + 1,
    status: "completed",
    prompt: "Synthetic prompt",
    response: "Synthetic answer",
  }));
  const calls: string[][] = [];
  const disclosure = {
    sessionId: "session-0",
    available: true,
    turns: [null, null, ...turns.slice(2)],
  };
  let turnResult = result(JSON.stringify(disclosure));
  const monitor = await reader(
    {
      session: {
        id: async () => "synthetic",
        cwd: async () => "/sample/project",
      },
      env: { get: async () => undefined },
      process: {
        run: async (argv) => {
          calls.push([...argv]);
          if (argv.includes("--caller-harness"))
            return result("", 1, "taube: Unknown option '--caller-harness'\n");
          if (argv[2] === "list")
            return result(
              JSON.stringify({ sessions: [unscoped, ...sessions] }),
            );
          return turnResult;
        },
      },
    },
    "linux",
  );
  expect(await monitor?.sessions()).toEqual({
    rows: sessions.slice(0, 32).map(({ id, status, requestId }) => ({
      id,
      alias: requestId,
      status,
      target: "",
      cwd: "",
      model: "",
    })),
    total: 34,
    running: 1,
    legacy: true,
  });
  expect(await monitor?.turns("unscoped", true)).toBeUndefined();
  expect(calls).toHaveLength(2);
  expect(await monitor?.turns("session-0", true)).toEqual(turns.slice(2));
  expect(calls.at(-1)).toEqual([
    "taube",
    "sessions",
    "turns",
    "session-0",
    "--dispatcher",
    dispatcher,
  ]);
  turnResult = result(JSON.stringify({ ...disclosure, turns: turns.slice(1) }));
  expect(await monitor?.turns("session-0", true)).toBeUndefined();
  turnResult = result("invalid json");
  expect(await monitor?.turns("session-0", true)).toBeUndefined();
  turnResult = result("", 1);
  await expect(monitor?.turns("session-0", true)).rejects.toThrow(
    "Read unavailable",
  );
});
