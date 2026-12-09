import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const fakeCli = `#!${process.execPath}
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.TEST_CALLS, JSON.stringify(args)+"\\n");
const host = args.includes("--host") ? "worker" : undefined;
const session = {id:"shared",acpSessionId:"acp",target:"test",status:"running",dispatcher:"desk",host,
  group:{id:"review",label:"writer",index:1,size:1}};
function emit(value) { console.log(JSON.stringify(value)); }
if (args[0]==="hosts") {
  emit({schemaVersion:1,checkedAt:"2026-01-01T00:00:00Z",hosts:["local","worker"].map(name=>({
    name,reachable:true,compatible:true,description:name+" machine",labels:["test"],
    status:{slots:{used:1,free:null},loadPerCore:1,freeMemoryBytes:4000}
  }))});
} else if (args[1]==="watch") {
  emit({type:"snapshot",sessions:[session]});
  await Bun.sleep(20000);
} else if (args[1]==="turns") {
  emit({host,sessionId:"shared",available:true,turns:[]});
} else if (args[1]==="stop") {
  emit({host,sessionId:"shared",status:"stopping"});
}
`;

for (const [cols, rows] of [
  [78, 20],
  [124, 30],
]) {
  test.skipIf(process.platform === "win32")(
    `host filter, overview, group details and stop through a ${cols}x${rows} terminal`,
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
            },
            terminal: {
              cols,
              rows,
              data(terminal, bytes) {
                output += decoder.decode(bytes, { stream: true });
                const frame = Bun.stripANSI(
                  output.split("\x1b[H").at(-1) ?? "",
                );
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
          expect(calls).toContainEqual(["hosts", "--json"]);
          expect(calls).toContainEqual([
            "sessions",
            "watch",
            "--all",
            "--host",
            "worker",
          ]);
          expect(calls).toContainEqual([
            "sessions",
            "watch",
            "--dispatcher",
            "desk",
            "--host",
            "worker",
          ]);
          expect(calls).toContainEqual([
            "sessions",
            "stop",
            "shared",
            "--dispatcher",
            "desk",
            "--host",
            "worker",
          ]);
          expect(calls.filter((argv) => argv[1] === "stop")).toHaveLength(1);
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
