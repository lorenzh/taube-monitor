// Feed the monitor's actual launch sites a synthetic CLI. A bad shebang
// resolves successfully but fails at spawn, asynchronously on Node.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { createHostDiscovery, createHostSources } from "../../src/hosts.ts";
import { discoverHosts, watchSource } from "../../src/monitor.ts";

const directory = mkdtempSync(join(tmpdir(), "monitor processes-"));
const cli = join(directory, "taube");
const log = join(directory, "log");
const env = {
  PATH: [directory, process.env.PATH].join(delimiter),
  LOSOFT_TAUBE_HOME: directory,
  LOG: log,
};
const scope = { kind: "dispatcher" as const, id: 'quoted "name" & %PATH%' };
const host = { name: "local", compatible: true, reachable: true };
const abort = new AbortController();
const calls = () =>
  readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

async function success() {
  writeFileSync(
    cli,
    `#!/usr/bin/env node
const fs=require("node:fs");
const args=process.argv.slice(2);
fs.appendFileSync(process.env.LOG,JSON.stringify([process.env.LOSOFT_TAUBE_HOME,fs.readFileSync(0,"utf8"),...args])+"\\n");
console.error("ignored diagnostic");
console.log(JSON.stringify(args[0]==="hosts"
 ? {schemaVersion:1,capabilities:{generationBoundSessions:true},checkedAt:"now",hosts:[${JSON.stringify(host)}]}
 : {type:"snapshot",sessions:[]}));
`,
    { mode: 0o755 },
  );
  const hosts = await discoverHosts(env, abort.signal);
  assert.deepEqual(
    hosts.map((h) => h.name),
    ["local"],
  );
  const events = [];
  for await (const event of watchSource(scope, env, "worker", abort.signal))
    events.push(event.type);
  assert.deepEqual(events, ["snapshot"]);
  assert.deepEqual(calls(), [
    [directory, "", "hosts", "--connected", "--json"],
    [
      directory,
      "",
      "sessions",
      "watch",
      "--dispatcher",
      scope.id,
      "--host",
      "worker",
    ],
  ]);
  const cancelled = AbortSignal.abort();
  await assert.rejects(discoverHosts(env, cancelled), { name: "AbortError" });
  assert.equal(calls().length, 2);
}

async function failure() {
  writeFileSync(cli, "#!/nonexistent-monitor-interpreter\n");
  const retry = Promise.withResolvers<void>();
  const notices: string[] = [];
  const sources = createHostSources(
    (name, signal) => watchSource(scope, env, name, signal),
    (notice) => notices.push(notice.kind),
    async () => {
      retry.resolve();
      throw new Error("end test");
    },
  );
  let reconciled = false;
  const discovery = createHostDiscovery(
    (signal) => discoverHosts(env, signal),
    () => {
      reconciled = true;
    },
    abort.signal,
  );
  try {
    sources.reconcile([host]);
    await discovery.refresh();
    assert.equal(reconciled, false);
    await retry.promise;
    assert.deepEqual(notices, ["reset", "stale"]);
    assert.equal(sources.fresh(), false);
    assert.equal(
      sources.localProblem(),
      "Unable to start Taube watch. Check that taube is installed.",
    );
    assert.equal(calls().length, 2);
  } finally {
    abort.abort();
    await discovery.close();
    await sources.close();
  }
}

try {
  await success();
  await failure();
} finally {
  rmSync(directory, { recursive: true, force: true });
}
