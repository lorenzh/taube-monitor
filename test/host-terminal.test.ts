import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const fakeCli = `#!${process.execPath}
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.TEST_CALLS, JSON.stringify(args)+"\\n");
const host = args.includes("--host") ? "worker" : undefined;
const session = {id:"shared",acpSessionId:"acp",target:"test",status:"running",dispatcher:"desk",host,
  group:{id:"review",label:"writer",index:1,size:1}};
const loss = process.env.TEST_CALLS + ".loss";
const recovered = process.env.TEST_CALLS + ".recovered";
async function waitFor(path) {
  while (!existsSync(path)) await Bun.sleep(10);
}
function emit(value) { console.log(JSON.stringify(value)); }
if (args[0]==="hosts") {
  emit({schemaVersion:1,capabilities:{generationBoundSessions:true},checkedAt:"2026-01-01T00:00:00Z",hosts:["local","worker"].map(name=>({
    name,connection:"open",masterGeneration:"gen1",reachable:true,compatible:true,description:name+" machine",labels:["test"],
    status:{slots:{used:1,free:null},loadPerCore:1,freeMemoryBytes:4000}
  }))});
} else if (args[1]==="list") {
  if (process.env.TEST_WATCH_LOSS && host && args.includes("--dispatcher") && !existsSync(loss)) {
    writeFileSync(loss, "");
    await waitFor(recovered);
  }
  emit({host,sessions:[session]});
} else if (args[1]==="watch") {
    const restarted = process.env.TEST_WATCH_LOSS && host && existsSync(loss);
    if (restarted) session.group.label = "recovered";
    emit({type:"snapshot",sessions:[session]});
    if (process.env.TEST_WATCH_LOSS && host && !restarted) await waitFor(loss);
    else await Bun.sleep(20000);
} else if (args[1]==="turns") {
  emit({host,sessionId:"shared",available:true,turns:[]});
} else if (args[1]==="stop") {
  emit({host,sessionId:"shared",status:"stopping"});
}
`;

for (const [cols, rows, outage] of [
  [78, 20, false],
  [124, 30, false],
  [124, 30, true],
] as const) {
  test.skipIf(process.platform === "win32")(
    outage
      ? "group stop requires a new confirmation after the watch recovers"
      : `host filter, overview, group details and stop through a ${cols}x${rows} terminal`,
    async () => {
      const root = await mkdtemp(join(tmpdir(), "monitor-host-test-"));
      const log = join(root, "calls");
      try {
        await writeFile(join(root, "taube"), fakeCli, { mode: 0o755 });
        const steps: [RegExp, string][] = [
          [/worker +1 agent/, "\x1bo"],
          [/worker machine/, "\x1bo"],
          [/Active sessions/, "\x1bh"],
          [/Host local/, "\x1bh"],
          [/Host worker/, "\r"],
          [/Overview/, "\x1bOR"],
          [/Enter Stop/, "\r"],
          [/Group stop requested\./, "q"],
        ];
        if (outage)
          steps.splice(
            steps.length - 1,
            0,
            [/Unable to request session stop\./, "\x1bOR"],
            [/Enter Stop/, "\r"],
          );
        let output = "";
        const decoder = new TextDecoder();
        const child = Bun.spawn(
          [process.execPath, join(import.meta.dir, "../src/cli.ts")],
          {
            env: {
              ...process.env,
              HOME: root,
              LOSOFT_TAUBE_HOME: join(root, ".taube"),
              XDG_CONFIG_HOME: root,
              PATH: [root, process.env.PATH].join(delimiter),
              TEST_CALLS: log,
              TEST_WATCH_LOSS: outage ? "1" : "",
            },
            terminal: {
              cols,
              rows,
              data(terminal, bytes) {
                output += decoder.decode(bytes, { stream: true });
                const frame = Bun.stripANSI(
                  output.split("\x1b[H").at(-1) ?? "",
                );
                if (outage && frame.includes("recovered"))
                  writeFileSync(`${log}.recovered`, "");
                const step = steps[0];
                if (step?.[0].test(frame)) {
                  steps.shift();
                  terminal.write(step[1]);
                }
              },
            },
          },
        );
        const timeout = setTimeout(() => child.kill("SIGKILL"), 4200);
        try {
          expect(await child.exited, Bun.stripANSI(output).slice(-2000)).toBe(
            0,
          );
          expect(steps).toHaveLength(0);
          const calls = (await readFile(log, "utf8"))
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line));
          expect(calls).toContainEqual(["hosts", "--connected", "--json"]);
          expect(calls).toContainEqual([
            "sessions",
            "watch",
            "--all",
            "--host",
            "worker",
            "--connected-only",
            "--master-generation",
            "gen1",
            "--output",
            "json",
          ]);
          expect(calls).toContainEqual([
            "sessions",
            "list",
            "--dispatcher",
            "desk",
            "--host",
            "worker",
            "--connected-only",
            "--master-generation",
            "gen1",
            "--output",
            "json",
          ]);
          expect(calls).toContainEqual([
            "sessions",
            "stop",
            "shared",
            "--dispatcher",
            "desk",
            "--host",
            "worker",
            "--connected-only",
            "--master-generation",
            "gen1",
          ]);
          expect(calls.filter((argv) => argv[1] === "stop")).toHaveLength(1);
          if (outage)
            expect(
              calls.filter(
                (argv) => argv[1] === "list" && argv.includes("--dispatcher"),
              ),
            ).toHaveLength(2);
        } finally {
          clearTimeout(timeout);
          child.terminal?.close();
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );
}
