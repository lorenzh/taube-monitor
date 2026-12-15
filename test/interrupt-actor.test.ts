// Who may interrupt, as the live monitor decides it. The fake Taube forwards
// `surfaces --caller` to the real CLI, so Taube's own caller rules apply.
import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { resolveTaube } from "../src/taube/resolve.ts";

const unidentified = "set TAUBE_DISPATCHER";
const asForeign = "needs --force";
const asOwner = "cancels the running turn";

// Every variable that Taube reads to identify a dispatcher or caller.
const identity = [
  "TAUBE_DISPATCHER",
  "TAUBE_INHERITED_CALLER_SIGNALS",
  "CODEX_THREAD_ID",
  "CODEX_TOOL_CALL_ID",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDECODE",
  "CLAUDE_CODE_CHILD_SESSION",
  "GROK_SESSION_ID",
  "GROK_HOOK_EVENT",
  "GROK_EVENT",
];

const inherited = (signals: Record<string, string>) => JSON.stringify(signals);

// Press i in the details of a running session and return what the monitor
// answers: the reason, or the footer of the opened input.
async function interruptAnswer(caller: Record<string, string>, owner: string) {
  const root = await mkdtemp(join(tmpdir(), "monitor-actor-"));
  const session = {
    id: "sample-run",
    acpSessionId: "acp-sample",
    dispatcher: owner,
    target: "codex",
    status: "running",
  };
  try {
    const target = resolveTaube(process.env);
    const surfaces = [
      target.executable,
      ...target.argvPrefix,
      "surfaces",
      "--caller",
    ];
    await writeFile(
      join(root, "taube"),
      `#!${process.execPath}
const argv = process.argv.slice(2);
const hold = () => new Promise((resolve) => setTimeout(resolve, 20000));
if (argv[0] === "surfaces" && argv[1] === "--caller") {
  const real = Bun.spawnSync(${JSON.stringify(surfaces)}, { env: process.env, stdout: "pipe" });
  process.stdout.write(real.stdout);
  process.exitCode = real.exitCode;
} else if (argv[0] === "sessions" && argv[1] === "watch") {
  console.log(JSON.stringify({ type: "snapshot", sessions: [${JSON.stringify(session)}] }));
  await hold();
} else if (argv[0] === "sessions" && argv[1] === "turns") {
  console.log(JSON.stringify({ sessionId: argv[2], available: true, turns: [] }));
  await hold();
} else process.exitCode = 1;
`,
      { mode: 0o755 },
    );
    const env: Record<string, string | undefined> = { ...process.env };
    for (const name of identity) delete env[name];
    let output = "";
    const decoder = new TextDecoder();
    const child = Bun.spawn(
      [process.execPath, join(import.meta.dir, "../src/cli.ts")],
      {
        env: {
          ...env,
          ...caller,
          HOME: root,
          LOSOFT_TAUBE_HOME: join(root, ".taube"),
          XDG_CONFIG_HOME: root,
          PATH: [root, process.env.PATH].join(delimiter),
        },
        terminal: {
          cols: 120,
          rows: 30,
          data(_, bytes) {
            output += Bun.stripANSI(decoder.decode(bytes, { stream: true }));
          },
        },
      },
    );
    const deadline = Date.now() + 8000;
    const answered = () =>
      [unidentified, asOwner].find((words) => output.includes(words));
    const until = async (done: () => unknown) => {
      while (!done() && Date.now() < deadline) await Bun.sleep(20);
    };
    try {
      await until(() => output.includes("running"));
      child.terminal?.write("\x1b[C");
      await until(() => output.includes("Session details"));
      // Repeat while the monitor is still asking Taube. An open input ends it.
      while (!answered() && Date.now() < deadline) {
        child.terminal?.write("i");
        await Bun.sleep(300);
      }
      await Bun.sleep(100);
      const answer = answered();
      if (answer === unidentified) return unidentified;
      return output.includes(asForeign) ? asForeign : answer;
    } finally {
      child.kill("SIGKILL");
      await child.exited;
      child.terminal?.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const cases: [string, Record<string, string>, string, string][] = [
  [
    "an inherited-only Grok ID",
    {
      GROK_SESSION_ID: "g",
      TAUBE_INHERITED_CALLER_SIGNALS: inherited({ grok: "g" }),
    },
    "lead",
    unidentified,
  ],
  [
    "a fresh Codex ID beside an inherited Claude ID",
    {
      CODEX_THREAD_ID: "fresh",
      CLAUDE_CODE_SESSION_ID: "old",
      TAUBE_INHERITED_CALLER_SIGNALS: inherited({ claude: "old" }),
    },
    "lead",
    asForeign,
  ],
  [
    "a fresh Claude ID beside an inherited Codex ID",
    {
      CODEX_THREAD_ID: "old",
      CLAUDE_CODE_SESSION_ID: "fresh",
      TAUBE_INHERITED_CALLER_SIGNALS: inherited({ codex: "old" }),
    },
    "lead",
    asForeign,
  ],
  [
    "two fresh IDs",
    { CODEX_THREAD_ID: "one", CLAUDE_CODE_SESSION_ID: "two" },
    "lead",
    unidentified,
  ],
  ["a fresh Grok ID", { GROK_SESSION_ID: "g" }, "lead", asForeign],
  [
    // Taube takes the dispatcher from the ID even when it is inherited.
    "one inherited Claude ID that owns the run",
    {
      CLAUDE_CODE_SESSION_ID: "old",
      TAUBE_INHERITED_CALLER_SIGNALS: inherited({ claude: "old" }),
    },
    "claude:old",
    asOwner,
  ],
];

test.skipIf(process.platform === "win32").each(cases)(
  "interrupt follows Taube's attribution for %s",
  async (_, caller, owner, expected) => {
    expect(await interruptAnswer(caller, owner)).toBe(expected);
  },
  15_000,
);
