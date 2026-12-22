import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
  createHostDiscovery,
  createHostSources,
  type Host,
  parseHosts,
} from "../src/hosts.ts";
import { discoverHosts, watchSource } from "../src/monitor.ts";

const inventory = {
  schemaVersion: 1,
  checkedAt: "now",
  capabilities: { generationBoundSessions: true },
  hosts: ["a", "b", "closed"].map((name) => ({
    name,
    connection: name === "closed" ? "closed" : "open",
    masterGeneration: "g1",
    reachable: null,
    compatible: null,
  })),
};

test("passive inventory requires explicit support and adds local even when no socket is open", () => {
  for (const capabilities of [undefined, { generationBoundSessions: false }])
    expect(() =>
      parseHosts(JSON.stringify({ ...inventory, capabilities })),
    ).toThrow("generation-bound");
  expect(parseHosts(JSON.stringify({ ...inventory, hosts: [] }))).toEqual([
    { name: "local" },
  ]);
});

const fake = `#!${process.execPath}
import {appendFileSync,existsSync,readFileSync} from "node:fs";
const args=process.argv.slice(2);
const home=process.env.LOSOFT_TAUBE_HOME;
if(args.join(" ")==="hosts --connected --json"){
  console.log(readFileSync(home+"/hosts","utf8"));
  process.exit(0);
}
const host=args[args.indexOf("--host")+1];
const gen=args[args.indexOf("--master-generation")+1];
appendFileSync(home+"/calls",JSON.stringify({pid:process.pid,args})+"\\n");
const session={id:"same",target:"test",status:"running",origin:{hostname:"desk"}};
if(gen==="g2") console.log(JSON.stringify({type:"status",session}));
console.log(JSON.stringify({type:"snapshot",sessions:gen==="g2"?[]:[session]}));
while(!existsSync(home+"/break-"+host)) await Bun.sleep(10);
console.log("broken");
await Bun.sleep(20000);
`;

async function until(condition: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!condition() && Date.now() < deadline) await Bun.sleep(10);
  expect(condition()).toBe(true);
}

test.skipIf(process.platform === "win32")(
  "a broken watch waits for rediscovery, reaps its child and replaces only its own rows",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "monitor-connected-"));
    const env = {
      LOSOFT_TAUBE_HOME: home,
      PATH: [home, process.env.PATH].join(delimiter),
    };
    const retry = Promise.withResolvers<void>();
    let requested = false;
    const live = createHostSources(
      (name, signal, masterGeneration) =>
        watchSource(
          { kind: "dispatcher", id: "desk", masterGeneration },
          env,
          name,
          signal,
        ),
      () => {},
      () => retry.promise,
      {
        rediscover: () => {
          requested = true;
        },
      },
    );
    try {
      await writeFile(join(home, "taube"), fake, { mode: 0o755 });
      await writeFile(join(home, "hosts"), JSON.stringify(inventory));
      const hosts = (
        await discoverHosts(env, new AbortController().signal)
      ).slice(1);
      expect(hosts.map((h) => h.name)).toEqual(["a", "b"]);
      live.reconcile(hosts);
      live.reconcile(hosts);
      await until(() => live.fresh("a") && live.fresh("b"));
      expect(new Set(live.rows().map((s) => s.id)).size).toBe(2);
      expect(live.rows()[0].originHostname).toBe("desk");
      await writeFile(join(home, "break-a"), "");
      await until(() => !live.fresh("a"));
      expect(live.rows()).toHaveLength(2);
      retry.resolve();
      await until(() => requested);
      expect(live.fresh("b")).toBe(true);
      live.reconcile([hosts[1]]);
      expect(live.rows()).toHaveLength(2);
      await rm(join(home, "break-a"));
      live.reconcile([{ ...hosts[0], masterGeneration: "g2" }, hosts[1]]);
      await until(() => live.fresh("a"));
      expect(live.rows().map((s) => s.host)).toEqual(["b"]);
      await live.close();
      const calls = (await readFile(join(home, "calls"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(calls).toHaveLength(3);
      for (const { pid, args } of calls) {
        expect(args).toEqual([
          "sessions",
          "watch",
          "--dispatcher",
          "desk",
          "--host",
          expect.stringMatching(/^[ab]$/),
          "--connected-only",
          "--master-generation",
          expect.stringMatching(/^g[12]$/),
          "--output",
          "json",
        ]);
        expect(() => process.kill(pid, 0)).toThrow();
      }
    } finally {
      retry.resolve();
      await live.close();
      await rm(home, { recursive: true, force: true });
    }
  },
  12000,
);

test("a pending probe cannot authorize a replacement after a disconnect", async () => {
  const abort = new AbortController();
  const probes: ReturnType<typeof Promise.withResolvers<Host[]>>[] = [];
  const observed: Host[][] = [];
  const discovery = createHostDiscovery(
    () => {
      const next = Promise.withResolvers<Host[]>();
      probes.push(next);
      return next.promise;
    },
    (hosts) => observed.push(hosts),
    abort.signal,
  );
  try {
    const replacement = discovery.refreshAfterCurrent();
    probes[0].resolve([{ name: "old" }]);
    await until(() => probes.length === 2);
    expect(observed).toEqual([]);
    probes[1].resolve([{ name: "new" }]);
    await replacement;
    expect(observed).toEqual([[{ name: "new" }]]);
  } finally {
    abort.abort();
    for (const probe of probes) probe.resolve([]);
    await discovery.close();
  }
});
