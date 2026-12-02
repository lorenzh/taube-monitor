import { expect, test } from "bun:test";
import { reader } from "../plugins/taube-monitor/hooks/reader";

function host(
  variables: Record<string, string>,
  stdout = "{}",
  truncated = false,
  version = "0.1.9",
  printHome?: string,
) {
  const calls: {
    argv: readonly string[];
    init?: { env?: Record<string, string>; timeoutMs?: number; cwd?: string };
  }[] = [];
  const api = {
    session: { id: async () => "sample", cwd: async () => "/sample" },
    env: { get: async (name: string) => variables[name] },
    process: {
      run: async (
        argv: readonly string[],
        init?: {
          env?: Record<string, string>;
          timeoutMs?: number;
          cwd?: string;
        },
      ) => {
        calls.push({ argv, init });
        const flag = argv.at(-1);
        return {
          stdout:
            flag === "--version"
              ? version
              : flag === "--print-home"
                ? (printHome ?? "")
                : stdout,
          stderr: "private diagnostic",
          isStdoutTruncated: truncated,
          isStderrTruncated: false,
          exitCode: flag === "--print-home" && printHome === undefined ? 1 : 0,
        };
      },
    },
  };
  return { api, calls };
}

test("the pane forwards the chosen home under the canonical name", async () => {
  for (const [preferred, legacy, expected] of [
    ["current", "legacy", "current"],
    ["  ", "legacy", "legacy"],
    ["", "  ", ""],
  ]) {
    const { api, calls } = host(
      { LOSOFT_TAUBE_HOME: preferred, LOSOFT_TABE_HOME: legacy },
      '{"sessions":[]}',
    );
    const source = await reader(api, "linux");
    await source?.sessions();
    const command = ["env", "-u", "LOSOFT_TABE_HOME", "taube"];
    const init = {
      env: { LOSOFT_TAUBE_HOME: expected },
      cwd: expected ? "/sample" : undefined,
      timeoutMs: 2000,
    };
    expect(calls).toEqual([
      ...(expected ? [{ argv: [...command, "--version"], init }] : []),
      {
        argv: [
          ...command,
          "sessions",
          "list",
          "--caller-harness",
          "claude",
          "--caller-session-id",
          "sample",
        ],
        init,
      },
    ]);
  }
});

test("the pane blocks old Taube CLIs before reading a custom home", async () => {
  const { api, calls } = host(
    { LOSOFT_TAUBE_HOME: "custom" },
    '{"sessions":[]}',
    false,
    "0.1.7",
  );
  const source = await reader(api, "linux");
  if (!source) throw new Error("Missing test dispatcher");
  await expect(source.sessions()).rejects.toThrow("could not verify");
  await expect(source.turns("sample")).rejects.toThrow("could not verify");
  expect(calls.map(({ argv }) => argv)).toEqual([
    ["taube", "--version"],
    ["taube", "--print-home"],
  ]);
});

test("the pane checks the dev CLI's resolved home under the session read environment", async () => {
  for (const [platform, cwd, home, reported, matches] of [
    ["linux", "/sample", "dir/../home ", "/sample/home \n", true],
    ["linux", "/sample", "dir/../home ", "/sample/home\n", false],
    ["linux", "/sample", "/custom//home/", "/custom/home\n", true],
    ["windows", "C:\\sample", "c:relative", "c:\\sample\\relative\r\n", true],
    ["windows", "C:\\sample", "\\rooted", "C:\\rooted\n", true],
    [
      "windows",
      "C:\\sample",
      "\\\\server\\share\\dir\\..\\home",
      "\\\\server\\share\\home\n",
      true,
    ],
  ] as const) {
    const { api, calls } = host(
      { LOSOFT_TAUBE_HOME: home },
      '{"sessions":[]}',
      false,
      "0.1.12-dev",
      reported,
    );
    api.session.cwd = async () => cwd;
    const source = await reader(api, platform);
    if (!source) throw new Error("Missing test dispatcher");
    if (matches) expect((await source.sessions()).rows).toEqual([]);
    else await expect(source.sessions()).rejects.toThrow("could not verify");
    expect(calls.map(({ argv }) => argv[1])).toEqual([
      "--version",
      "--print-home",
      ...(matches ? ["sessions"] : []),
    ]);
    for (const { init } of calls) {
      expect(init).toEqual({
        env: { LOSOFT_TAUBE_HOME: home },
        cwd,
        timeoutMs: 2000,
      });
    }
  }
});

test("pane bounds preserve scoped counts and clip disclosed text", async () => {
  const sessions = Array.from({ length: 40 }, (_, i) => ({
    id: `session-${i}`,
    status: "running",
    target: "codex",
    dispatcher: "claude:sample",
    prompt: "PRIVATE",
  }));
  const result = await (
    await reader(host({}, JSON.stringify({ sessions })).api)
  )?.sessions();
  expect(result?.total).toBe(40);
  expect(result?.running).toBe(40);
  expect(result?.rows).toHaveLength(32);
  expect(JSON.stringify(result)).not.toContain("PRIVATE");
  const turns = Array.from({ length: 8 }, (_, i) => ({
    number: i + 1,
    status: "completed",
    prompt: "sample",
    response: "answer\n".repeat(150),
  }));
  const source = await reader(
    host({}, JSON.stringify({ sessionId: "session-0", available: true, turns }))
      .api,
  );
  const recent = await source?.turns("session-0");
  expect(recent?.map((t) => t.number)).toEqual([4, 5, 6, 7, 8]);
  expect(recent?.[0].response.length).toBeLessThanOrEqual(601);
  expect(recent?.[0].response).not.toContain("\n");
});

test("truncated output and invalid session IDs cannot produce pane data", async () => {
  const { api, calls } = host({}, '{"sessions":[]}', true);
  const source = await reader(api);
  if (!source) throw new Error("Missing test dispatcher");
  await expect(source.sessions()).rejects.toThrow("Read unavailable");
  await expect(source.turns("--all")).rejects.toThrow("Invalid session");
  expect(calls).toHaveLength(1);
});

test("missing Claude identities produce no reader", async () => {
  for (const [id, variables] of [
    ["", {}],
    ["", { TAUBE_DISPATCHER: "shared" }],
  ] as const) {
    const { api, calls } = host(variables);
    api.session.id = async () => id;
    expect(await reader(api)).toBeUndefined();
    expect(calls).toEqual([]);
  }
});

test("paired reads use the Claude host ID and exclude foreign and unattributed rows", async () => {
  const { api, calls } = host({
    TAUBE_DISPATCHER: "shared",
    CODEX_THREAD_ID: "inherited",
  });
  const caller = {
    host: "claude",
    conversationId: "sample",
    source: "detected",
  };
  const row = { status: "running", dispatcher: "shared" };
  const sessions = [
    { ...row, id: "own", caller },
    { ...row, id: "foreign", caller: { ...caller, conversationId: "other" } },
    { ...row, id: "other-host", caller: { ...caller, host: "codex" } },
    { ...row, id: "unattributed" },
    { ...row, id: "legacy", dispatcher: "claude:sample" },
    { ...row, id: "explicit-null", dispatcher: "claude:sample", caller: null },
    {
      ...row,
      id: "source-missing",
      dispatcher: "claude:sample",
      caller: { host: "claude", conversationId: "sample" },
    },
    {
      ...row,
      id: "unknown",
      dispatcher: "claude:sample",
      caller: { host: null, conversationId: null, source: "unknown" },
    },
  ];
  const run = api.process.run;
  api.process.run = async (argv, init) => ({
    ...(await run(argv, init)),
    stdout:
      argv[2] === "list"
        ? JSON.stringify({ sessions })
        : JSON.stringify({ sessionId: "own", available: true, turns: [] }),
  });
  const source = await reader(api);
  if (!source) throw new Error("Missing test caller");
  const list = await source.sessions();
  expect(list.rows.map((s) => s.id)).toEqual(["own", "legacy"]);
  expect(list).toMatchObject({ running: 2, total: 2, legacy: false });
  expect(await source.turns("own")).toEqual([]);
  expect(await source.turns("foreign")).toBeUndefined();
  const filters = [
    "--caller-harness",
    "claude",
    "--caller-session-id",
    "sample",
  ];
  expect(calls.map(({ argv }) => argv)).toEqual([
    ["taube", "sessions", "list", ...filters],
    ["taube", "sessions", "turns", "own", ...filters],
    ["taube", "sessions", "turns", "foreign", ...filters],
  ]);
});

test("only explicit unsupported flags allow canonical legacy reads", async () => {
  const { api, calls } = host({ TAUBE_DISPATCHER: "shared" });
  const row = { status: "completed", dispatcher: "claude:sample" };
  const sessions = [
    { ...row, id: "legacy" },
    {
      ...row,
      id: "foreign",
      caller: { host: "claude", conversationId: "other" },
    },
    { ...row, id: "unknown", caller: { source: "unknown" } },
    { ...row, id: "arbitrary", dispatcher: "shared" },
    { ...row, id: "prefix", dispatcher: "claude:sample-other" },
  ];
  let failure = "taube: Unknown option '--caller-harness'\n";
  const run = api.process.run;
  api.process.run = async (argv, init) => {
    const result = await run(argv, init);
    if (argv.includes("--caller-harness"))
      return { ...result, exitCode: 1, stderr: failure, stdout: "" };
    return {
      ...result,
      stdout:
        argv[2] === "list"
          ? JSON.stringify({ sessions })
          : JSON.stringify({ sessionId: "legacy", available: true, turns: [] }),
    };
  };
  const source = await reader(api);
  if (!source) throw new Error("Missing test caller");
  const list = await source.sessions();
  expect(list.legacy).toBe(true);
  expect(list.rows.map((s) => s.id)).toEqual(["legacy"]);
  expect(await source.turns("legacy", list.legacy)).toEqual([]);
  expect(await source.turns("foreign", list.legacy)).toBeUndefined();
  expect(await source.turns("arbitrary", list.legacy)).toBeUndefined();
  expect(calls.slice(1).map(({ argv }) => argv)).toEqual([
    ["taube", "sessions", "list", "--dispatcher", "claude:sample"],
    ["taube", "sessions", "turns", "legacy", "--dispatcher", "claude:sample"],
  ]);

  failure = "taube: could not read the session store";
  calls.length = 0;
  await expect(source.sessions()).rejects.toThrow("Read unavailable");
  expect(calls).toHaveLength(1);
});

test("relative homes use the path rules of the host running Taube", async () => {
  for (const [platform, path, pinned] of [
    ["linux", String.raw`C:\data`, true],
    ["linux", String.raw`\relative`, true],
    ["linux", "/var/tmp/data", false],
    ["windows", String.raw`\relative`, true],
    ["windows", "C:data", true],
    ["windows", String.raw`C:\data`, false],
    ["windows", String.raw`\\server\share\data`, false],
    ["unknown", "/var/tmp/data", true],
  ] as const) {
    const { api, calls } = host({ LOSOFT_TAUBE_HOME: path }, '{"sessions":[]}');
    const original = await reader(api, platform);
    api.session.cwd = async () => "/another";
    const next = await reader(api, platform);
    expect(original?.scope === next?.scope).toBe(!pinned);
    await original?.sessions();
    expect(calls[0]?.init?.cwd).toBe("/sample");
  }
});

test("a change in the host's default home invalidates its cached scope and each read pins its original home", async () => {
  for (const [platform, name] of [
    ["linux", "HOME"],
    ["windows", "USERPROFILE"],
  ] as const) {
    const vars: Record<string, string> = {
      [name]: platform === "linux" ? "/old" : "C:/old",
    };
    const { api, calls } = host(vars, '{"sessions":[]}');
    const old = vars[name];
    const original = await reader(api, platform);
    vars[name] += "-new";
    const next = await reader(api, platform);
    expect(original?.scope).not.toBe(next?.scope);
    await original?.sessions();
    expect(calls[0]?.init?.env?.[name]).toBe(old);
    expect(calls[0]?.init?.cwd).toBeUndefined();
  }
});
