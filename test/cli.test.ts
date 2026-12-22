import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { version as taubeVersion } from "@losoft/taube/package.json";
import { pinTaube } from "../.github/scripts/taube-dependency";
import { version } from "../package.json";

const root = join(import.meta.dir, "..");
const home = mkdtempSync(join(tmpdir(), "taube-monitor-cli-home-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

function isolatedEnv(home: string) {
  return {
    ...process.env,
    HOME: home,
    LOSOFT_TAUBE_HOME: join(home, ".taube"),
    XDG_CONFIG_HOME: join(home, ".config"),
    // A developer's harness IDs would make the monitor ask Taube who it is.
    CODEX_THREAD_ID: undefined,
    CLAUDE_CODE_SESSION_ID: undefined,
    GROK_SESSION_ID: undefined,
  };
}

function run(args: string[], input = "") {
  const result = Bun.spawnSync([process.execPath, "src/cli.ts", ...args], {
    cwd: root,
    env: isolatedEnv(home),
    stdin: Buffer.from(input),
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

test("reads the example file and reports sorted sessions with exact JSON fields", () => {
  const result = run(["--json", "examples/watch.ndjson"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toBe("");
  expect(JSON.parse(result.stdout)).toStrictEqual({
    total: 3,
    counts: { running: 0, completed: 1, failed: 1, interrupted: 1 },
    sessions: [
      { id: "demo-01", target: "codex", status: "completed" },
      { id: "demo-02", target: "claude", status: "failed" },
      { id: "demo-03", target: "grok", status: "interrupted" },
    ],
  });
});

test("reads stdin, replaces scope, and keeps only the latest record per ID", () => {
  const session = { id: "demo-a", target: "draft", status: "running" };
  const input = [
    { type: "status", session: { ...session, id: "discarded" } },
    { type: "snapshot", sessions: [{ ...session, id: "old-scope" }] },
    {
      type: "snapshot",
      sessions: [session, { ...session, target: "revised" }],
    },
    { type: "status", session: { ...session, id: "demo-b" } },
    {
      type: "status",
      session: {
        id: "demo-b",
        target: "final",
        status: "completed",
        output: "synthetic-extra",
      },
    },
  ]
    .map((event) => JSON.stringify(event))
    .join("\n\n");
  const result = run(["--json"], input);
  expect(result.code).toBe(0);
  expect(result.stderr).toBe("");
  expect(JSON.parse(result.stdout)).toStrictEqual({
    total: 2,
    counts: { running: 1, completed: 1, failed: 0, interrupted: 0 },
    sessions: [
      { id: "demo-a", target: "revised", status: "running" },
      { id: "demo-b", target: "final", status: "completed" },
    ],
  });
});

test("reports a queued session in the total without counting it as finished", () => {
  const session = { id: "demo-wait", target: "draft", status: "queued" };
  const result = run(["--json"], JSON.stringify({ type: "status", session }));
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toStrictEqual({
    total: 1,
    counts: { running: 0, completed: 0, failed: 0, interrupted: 0 },
    sessions: [session],
  });
});

test("renders Markdown headings and protects its table cells", () => {
  const result = run(
    [],
    JSON.stringify({
      type: "status",
      session: {
        id: "demo|cell\nnext",
        target: "first|part\nsecond",
        status: "running",
        prompt: "synthetic-hidden-prompt",
      },
    }),
  );
  expect(result.code).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toMatch(/^#+\s+\S/m);
  expect(
    result.stdout
      .split("\n")
      .some(
        (line) =>
          /demo.*cell.*next/.test(line) &&
          /first.*part.*second/.test(line) &&
          line.includes("running"),
      ),
  ).toBe(true);
  expect(result.stdout).not.toContain("demo|cell");
  expect(result.stdout).not.toContain("first|part");
  expect(result.stdout).not.toContain("synthetic-hidden-prompt");
});

test.each([
  ["invalid JSON", '{"type":"synthetic-private"'],
  ["unknown event", '{"type":"synthetic-private"}'],
  [
    "invalid snapshot",
    '{"type":"snapshot","sessions":{"id":"synthetic-private"}}',
  ],
  [
    "empty target",
    '{"type":"snapshot","sessions":[{"id":"synthetic-private","target":"","status":"running"}]}',
  ],
  [
    "empty ID",
    '{"type":"status","session":{"id":"","target":"synthetic-private","status":"running"}}',
  ],
  [
    "missing target",
    '{"type":"snapshot","sessions":[{"id":"synthetic-private","status":"queued"}]}',
  ],
  [
    "missing ID",
    '{"type":"status","session":{"target":"synthetic-private","status":"queued"}}',
  ],
  [
    "non-string status",
    '{"type":"status","session":{"id":"demo-a","target":"draft","status":42}}',
  ],
])("reports %s on physical line three", (_, invalidLine) => {
  const validLine =
    '{"type":"status","session":{"id":"demo-a","target":"draft","status":"running"}}';
  const result = run(["--json"], `${validLine}\n\n${invalidLine}\n`);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toMatch(/\bline\s*[:#]?\s*3\b/i);
  expect(result.stderr).not.toContain("synthetic-private");
});

test("accepts empty input and help, and rejects surplus arguments", () => {
  const empty = run(["--json"]);
  expect(empty.code).toBe(0);
  expect(JSON.parse(empty.stdout)).toStrictEqual({
    total: 0,
    counts: { running: 0, completed: 0, failed: 0, interrupted: 0 },
    sessions: [],
  });

  for (const flag of ["--help", "-h"]) {
    const help = run([flag]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("taube-monitor report [--json] [FILE]");
    expect(help.stdout).toContain("~/.taube/monitor/config.json");
    expect(help.stdout).toContain("LOSOFT_TAUBE_HOME");
    expect(help.stdout).toContain(
      "Tab and Shift+Tab jump to your next and previous messages",
    );
    expect(help.stdout).toContain("Requires Node.js 22.13");
    expect(help.stdout).not.toContain("Bun");
    expect(help.stdout).toContain("or the installed Taube dependency");
    expect(help.stdout).not.toContain("requires taube on PATH");
    expect(help.stdout).not.toContain("LOSOFT_TABE_HOME");
    expect(help.stdout).toContain(
      "session, host, alias, project, harness, status, model, effort, context, progress, dispatcher, caller, started, finished, duration, directory",
    );
    expect(run(["report", flag]).code).toBe(0);
    expect(run(["--monitor", flag]).code).toBe(0);
  }
  for (const args of [
    ["--unknown"],
    ["examples/watch.ndjson", "extra.ndjson"],
  ]) {
    expect(run(args).code).not.toBe(0);
  }
});

test("supports explicit and implicit reports and prints the package version", () => {
  const file = "examples/watch.ndjson";
  expect(run(["report", "--json", file])).toEqual(run(["--json", file]));
  expect(run(["report", "--json"])).toEqual(run(["--json"]));
  const markdown = run(["report", file]);
  expect(markdown).toEqual(run([file]));
  expect(markdown.stdout).toContain("# Taube session report");
  expect(markdown.stdout).toContain("| Taube ID | Harness | Status |");
  expect(run(["--version"])).toEqual({
    code: 0,
    stdout: `${version}\n`,
    stderr: "",
  });
});

test("direct and legacy monitor flags require a terminal", () => {
  for (const args of [
    ["--demo"],
    ["--mine"],
    ["--dispatcher", "example"],
    ["--preset", "vim"],
    ["--monitor"],
  ]) {
    expect(run(args)).toEqual({
      code: 1,
      stdout: "",
      stderr: "Monitor requires a terminal on stdin and stdout.\n",
    });
  }
  for (const args of [
    ["--dispatcher"],
    ["--preset"],
    ["--mine", "--demo"],
    ["--demo", "--json"],
  ]) {
    const result = run(args);
    expect(result.code).toBe(1);
    expect(result.stderr).toStartWith("Usage: taube-monitor");
  }
});

async function expectScopedReads(
  invocation: string,
  home: string,
  scope: string[],
  {
    customHome,
    probeHome,
    blocked,
  }: {
    customHome: boolean;
    probeHome?: boolean;
    blocked?: boolean;
  },
) {
  const calls = (await readFile(invocation, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const probes = !customHome ? [] : [{ args: ["--version"], canonical: home }];
  if (probeHome) probes.push({ args: ["--print-home"], canonical: home });
  const reads = blocked
    ? []
    : [
        {
          args: ["sessions", "watch", ...scope],
          canonical: home,
        },
        {
          args: ["sessions", "turns", "synthetic-watch", "--watch", ...scope],
          canonical: home,
        },
      ];
  // Discovery and the local watch start independently.
  expect(calls.filter((call) => call.args[0] === "hosts")).toEqual(
    blocked
      ? []
      : [{ args: ["hosts", "--connected", "--json"], canonical: home }],
  );
  expect(calls.filter((call) => call.args[0] === "workflow")).toEqual(
    blocked ? [] : [{ args: ["workflow", "watch", ...scope], canonical: home }],
  );
  expect(
    calls.filter((call) => !["hosts", "workflow"].includes(call.args[0])),
  ).toEqual([...probes, ...reads]);
}

test.skipIf(process.platform === "win32")(
  "passes the resolved home to watch and turns and skips unknown lines live and offline",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "taube-monitor-cli-"));
    try {
      const watcher = join(dir, "taube");
      const invocation = join(dir, "args.json");
      await writeFile(
        watcher,
        `#!/usr/bin/env bun
import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
const { LOSOFT_TAUBE_HOME: canonical, LOSOFT_TABE_HOME: legacy } = process.env;
appendFileSync(${JSON.stringify(invocation)}, JSON.stringify({ args, canonical, legacy }) + "\\n");
if (args[0] === "--version") {
  console.log(process.env.TEST_TAUBE_VERSION);
  process.exit(0);
}
if (args[0] === "--print-home") {
  const behavior = process.env.TEST_TAUBE_PRINT_HOME;
  if (!behavior) process.exit(1);
  console.log(behavior === "match" ? canonical : process.env.HOME + "/.taube");
  process.exit(0);
}
if (args[0]==="workflow")process.exit(1);
if (args[1] === "turns") {
  while (!readFileSync(${JSON.stringify(invocation)}, "utf8").includes('"workflow"')) await Bun.sleep(5);
  // Keep the fixture open until the independent discovery child logs its argv.
  while (!readFileSync(${JSON.stringify(invocation)}, "utf8").includes('"hosts"')) await Bun.sleep(5);
  console.log(JSON.stringify({sessionId: args[2], available: true, turns: []}));
} else {
  console.log(JSON.stringify({type: "snapshot", sessions: []}));
  console.log(JSON.stringify({type: "heartbeat"}));
  console.log(JSON.stringify({type: "status", session: {id: "synthetic-watch", acpSessionId: "acp-watch", target: "codex", status: "running"}}));
}
setInterval(() => {}, 1000);
`,
      );
      await chmod(watcher, 0o755);
      const cases = [
        {
          args: [],
          scope: ["--all"],
          canonical: " chosen home/old/../sessions ",
          legacy: "other",
          expected: " chosen home/sessions ",
        },
        {
          args: ["--mine"],
          scope: ["--mine"],
          canonical: " \t",
          legacy: " legacy home ",
          expected: " legacy home ",
        },
        {
          args: ["--preset", "vim", "--dispatcher", "example"],
          scope: ["--dispatcher", "example"],
          canonical: " ",
          legacy: "\t",
        },
        {
          args: ["--dispatcher", 'alpha "quoted" & %PATH% | < > ^'],
          scope: ["--dispatcher", 'alpha "quoted" & %PATH% | < > ^'],
        },
        { args: ["--monitor"], scope: ["--all"], cliVersion: "0.1.7" },
        {
          args: [],
          scope: ["--all"],
          canonical: " custom ",
          expected: " custom ",
          cliVersion: "0.1.7",
          probeHome: true,
          printHome: "match",
        },
        {
          args: [],
          scope: ["--all"],
          canonical: "custom",
          expected: "custom",
          cliVersion: "0.1.12-dev",
          probeHome: true,
          printHome: "other",
          blocked: true,
        },
        {
          args: [],
          scope: ["--all"],
          canonical: "custom",
          expected: "custom",
          cliVersion: "0.1.7",
          probeHome: true,
          blocked: true,
        },
        { args: ["--demo"], scope: null },
      ];
      for (const {
        args,
        scope,
        canonical,
        legacy,
        expected = ".taube",
        cliVersion = "0.1.9",
        probeHome,
        printHome,
        blocked,
      } of cases) {
        await rm(invocation, { force: true });
        const ready = scope
          ? ["acp-watch"]
          : ["review-parser", "cmp-parser", "readme-check"];
        const decoder = new TextDecoder();
        let output = "";
        let inspecting = false;
        let quit = false;
        const child = Bun.spawn(
          [process.execPath, join(root, "src/cli.ts"), ...args],
          {
            cwd: dir,
            env: {
              ...isolatedEnv(dir),
              LOSOFT_TAUBE_HOME: canonical,
              LOSOFT_TABE_HOME: legacy,
              PATH: `${dir}:${process.env.PATH}`,
              TEST_TAUBE_VERSION: cliVersion,
              TEST_TAUBE_PRINT_HOME: printHome,
            },
            terminal: {
              cols: 120,
              rows: 24,
              data(terminal, bytes) {
                output += decoder.decode(bytes, { stream: true });
                if (scope && !inspecting && output.includes("acp-watch")) {
                  inspecting = true;
                  terminal.write("\x1b[C");
                } else if (
                  !quit &&
                  (scope
                    ? output.includes("No turns yet.")
                    : ready.every((value) => output.includes(value)))
                ) {
                  quit = true;
                  terminal.write("q");
                }
              },
            },
          },
        );
        const timeout = setTimeout(() => child.kill("SIGKILL"), 2_000);
        try {
          expect(await child.exited, output).toBe(blocked ? 1 : 0);
          if (blocked) {
            expect(output).toContain(
              "Taube could not verify the configured home",
            );
          } else {
            for (const value of ready) expect(output).toContain(value);
            expect(output).not.toContain("Taube watch stopped");
          }
          if (scope) {
            await expectScopedReads(invocation, join(dir, expected), scope, {
              customHome: expected !== ".taube",
              probeHome,
              blocked,
            });
          } else {
            expect(await Bun.file(invocation).exists()).toBe(false);
            expect(output).not.toMatch(/sample-0[123]/);
          }
        } finally {
          clearTimeout(timeout);
          child.terminal?.close();
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  12_000,
);

test("local prepack and explicit release builds ship the stamped Node CLI", async () => {
  const dir = await mkdtemp(join(tmpdir(), "taube-monitor-pack-"));
  try {
    const installed = join(dir, "install");
    const cache = join(dir, "cache");
    await mkdir(installed);
    const npm = async (args: string[], cwd: string) => {
      const log = join(dir, "npm-stdout");
      const output = await open(log, "w");
      try {
        const result = Bun.spawnSync(
          ["npm", ...args, "--offline", "--cache", cache],
          {
            cwd,
            env: { ...process.env, npm_config_update_notifier: "false" },
            stdout: output.fd,
            stderr: "inherit",
            timeout: 10_000,
          },
        );
        expect(result.exitCode).toBe(0);
      } finally {
        await output.close();
      }
      return readFile(log, "utf8");
    };
    // Pack the monitor as a stable release does: with the Taube dependency
    // pinned to a release instead of the nightly build on main.
    const releasedTaube = taubeVersion.split("-")[0];
    const stage = join(dir, "stage");
    await cp(join(root, "src"), join(stage, "src"), { recursive: true });
    for (const file of ["LICENSE", "README.md"])
      await cp(join(root, file), join(stage, file));
    await cp(join(root, "scripts/build.ts"), join(stage, "scripts/build.ts"));
    await symlink(
      join(root, "node_modules"),
      join(stage, "node_modules"),
      "junction",
    );
    const manifest = await readFile(join(root, "package.json"), "utf8");
    const packed = async (scripts = false) => {
      const [result] = JSON.parse(
        await npm(
          [
            "pack",
            "--json",
            "--pack-destination",
            dir,
            ...(scripts ? [] : ["--ignore-scripts"]),
          ],
          stage,
        ),
      );
      return result;
    };
    const verify = (
      filename: string,
      expected: string,
      dependency: string,
      env: NodeJS.ProcessEnv = {},
    ) =>
      spawnSync(
        "node",
        [
          join(root, ".github/scripts/verify-archive.mjs"),
          join(dir, filename),
          expected,
          dependency,
        ],
        { encoding: "utf8", env: { ...process.env, ...env } },
      );
    await writeFile(join(stage, "package.json"), manifest);
    const missing = await packed();
    expect(verify(missing.filename, version, "next").stderr).toContain(
      "Missing bundle",
    );
    const local = await packed(true);
    const checked = verify(local.filename, version, "next");
    expect(checked.status, checked.stderr).toBe(0);
    expect(
      verify(local.filename, version, "next", { INTEGRITY: "sha512-mismatch" })
        .stderr,
    ).toContain("Archive integrity mismatch");
    const head = "a".repeat(40);
    const prerelease = "1.2.3-next.7";
    await writeFile(
      join(stage, "package.json"),
      JSON.stringify({
        ...JSON.parse(manifest),
        version: prerelease,
        gitHead: head,
      }),
    );
    const nightly = await packed(true);
    const preview = verify(nightly.filename, prerelease, "next", {
      EXPECTED_HEAD: head,
      INTEGRITY: nightly.integrity,
    });
    expect(preview.status, preview.stderr).toBe(0);
    expect(
      verify(nightly.filename, prerelease, "next", {
        EXPECTED_HEAD: "b".repeat(40),
        INTEGRITY: nightly.integrity,
      }).stderr,
    ).toContain("Archive commit mismatch");
    const stamped = "1.2.3";
    expect(verify(local.filename, stamped, "next").stderr).toContain(
      "Unexpected release version",
    );
    await writeFile(
      join(stage, "package.json"),
      JSON.stringify({
        ...JSON.parse(pinTaube(manifest, releasedTaube)),
        version: stamped,
        gitHead: head,
      }),
    );
    const stale = await packed();
    expect(
      verify(stale.filename, stamped, `~${releasedTaube}`).stderr,
    ).toContain("Stale bundle");
    const build = spawnSync(process.execPath, ["run", "build"], {
      cwd: stage,
      encoding: "utf8",
    });
    expect(build.status, build.stderr).toBe(0);
    const pack = await packed();
    const check = verify(pack.filename, stamped, `~${releasedTaube}`, {
      EXPECTED_HEAD: head,
    });
    expect(check.status, check.stderr).toBe(0);
    expect(pack.files.map(({ path }: { path: string }) => path).sort()).toEqual(
      ["LICENSE", "README.md", "dist/cli.js", "package.json"],
    );
    const fixture = join(dir, "taube-fixture");
    await mkdir(fixture);
    await writeFile(
      join(fixture, "package.json"),
      JSON.stringify({
        name: "@losoft/taube",
        version: releasedTaube,
        bin: { taube: "fixture.cjs" },
      }),
    );
    await writeFile(
      join(fixture, "fixture.cjs"),
      `#!/usr/bin/env node
const { writeSync } = require("node:fs");
if (process.argv[2] === "--version") {
  writeSync(1, ${JSON.stringify(releasedTaube)});
} else if (process.argv.slice(2).join(" ") === "sessions watch --all") {
  writeSync(1, JSON.stringify({ type: "snapshot", sessions: [] }) + "\\n");
  setInterval(() => {}, 1000);
}
`,
    );
    const [taubePack] = JSON.parse(
      await npm(["pack", "--json", "--pack-destination", dir], fixture),
    );
    await npm(
      [
        "install",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--no-package-lock",
        join(dir, pack.filename),
        join(dir, taubePack.filename),
      ],
      installed,
    );
    const bin = join(
      installed,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "taube-monitor.cmd" : "taube-monitor",
    );
    for (const [args, expected] of [
      [["--version"], `${stamped}\n`],
      [["report", "--json"], '{"total":0,'],
    ] as const) {
      const result = Bun.spawnSync([bin, ...args], {
        cwd: installed,
        env: isolatedEnv(dir),
        stdin: Buffer.alloc(0),
        stdout: "pipe",
        stderr: "pipe",
        timeout: 2_000,
      });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toStartWith(expected);
    }

    if (process.platform !== "win32") {
      const runtimePath = join(dir, "runtime");
      const fallbackPath = join(dir, "fallback-runtime");
      const node = Bun.which("node");
      if (!node)
        throw new Error("Node.js is required for the npm package test.");
      for (const path of [runtimePath, fallbackPath]) {
        await mkdir(path);
        await symlink(node, join(path, "node"));
      }

      const external = join(runtimePath, "taube");
      await writeFile(
        external,
        `#!/usr/bin/env node
const { writeSync } = require("node:fs");
const session = { id: "external", acpSessionId: "ext-acp", target: "codex", status: "running" };
writeSync(1, JSON.stringify({ type: "snapshot", sessions: [session] }) + "\\n");
setInterval(() => {}, 1000);
`,
      );
      await chmod(external, 0o755);

      const npmBin = Bun.which("npm");
      if (!npmBin) throw new Error("npm is required for the npm package test.");
      const npmExec = [
        npmBin,
        "exec",
        "--ignore-scripts",
        "--yes",
        "--offline",
        "--cache",
        cache,
        "--package",
        join(dir, pack.filename),
        "--package",
        join(dir, taubePack.filename),
        "--",
        "taube-monitor",
      ];
      const cases = [
        {
          argv: [...npmExec, "--demo"],
          path: fallbackPath,
          home: join(dir, ".taube"),
          expected: "review-parser",
        },
        {
          argv: [bin],
          path: fallbackPath,
          home: join(dir, "synthetic-taube-home"),
          expected: "Live · all dispatchers",
        },
        {
          argv: npmExec,
          path: fallbackPath,
          home: join(dir, ".taube"),
          expected: "Live · all dispatchers",
        },
        {
          argv: npmExec,
          path: runtimePath,
          home: join(dir, ".taube"),
          expected: "ext-acp",
        },
      ];
      for (const { argv, path, home, expected } of cases) {
        let output = "";
        let ready = false;
        const decoder = new TextDecoder();
        const child = Bun.spawn(argv, {
          cwd: dir,
          env: {
            ...isolatedEnv(dir),
            PATH: path,
            LOSOFT_TAUBE_HOME: home,
            npm_config_script_shell: "/bin/sh",
            npm_config_update_notifier: "false",
          },
          terminal: {
            cols: 120,
            rows: 24,
            data(terminal, bytes) {
              output += decoder.decode(bytes, { stream: true });
              if (!ready && output.includes(expected)) {
                ready = true;
                terminal.write("q");
              }
            },
          },
        });
        const timeout = setTimeout(() => child.kill("SIGKILL"), 5_000);
        try {
          expect(await child.exited, output).toBe(0);
          expect(output).toContain(expected);
        } finally {
          clearTimeout(timeout);
          child.terminal?.close();
        }
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 25_000);
