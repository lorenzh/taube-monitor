import { expect, test } from "bun:test";
import { Readable } from "node:stream";
import { createSourceSelection } from "../src/app/source-selection.ts";
import { createDashboard } from "../src/dashboard.ts";
import {
  createHostDiscovery,
  createHostSources,
  type Host,
  parseHosts,
  reconnectWait,
} from "../src/hosts.ts";
import { sourceEvents, watchArgs } from "../src/monitor.ts";
import { resolveMonitorConfig } from "../src/monitor-config.ts";
import {
  interruptArgs,
  interruptAvailability,
  parseInterrupt,
} from "../src/session-interrupt.ts";
import { parseReceipt, replyArgs } from "../src/session-reply.ts";
import { createSessionStop, stopGroup } from "../src/session-stop.ts";
import { listEntries } from "../src/state/session-groups.ts";
import { groupConversations } from "../src/state/session-lineage.ts";
import type { SourceNotice } from "../src/taube/source-frames.ts";
import { createTurnReader } from "../src/turns.ts";

const record = {
  id: "same",
  target: "test",
  status: "running",
  dispatcher: "desk",
  acpSessionId: "acp",
};
const group = { id: "review", label: "writer", index: 1, size: 1 };
const local = { name: "local", reachable: true, compatible: true };
const remote = { ...local, name: "worker" };
function wire(event: unknown) {
  return Buffer.from(`${JSON.stringify(event)}\n`);
}
async function records(host: string, rows: object[]) {
  const events = sourceEvents(
    Readable.from([wire({ type: "snapshot", sessions: rows })]),
    host,
  );
  const event = (await events.next()).value;
  if (event?.type !== "snapshot") throw new Error("Missing snapshot");
  return event.sessions;
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("an outage retains only its stale rows until its next snapshot; removal retires the source", async () => {
  const writers = new Map<
    string,
    ReadableStreamDefaultController<Uint8Array>
  >();
  const retry: { ms: number; resolve: () => void }[] = [];
  const notices: SourceNotice[] = [];
  const sources = createHostSources(
    (host, signal) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          writers.set(host, controller);
          signal.addEventListener(
            "abort",
            () => {
              try {
                controller.close();
              } catch {}
            },
            { once: true },
          );
        },
      });
      return sourceEvents(stream, host);
    },
    (notice) => {
      notices.push(notice);
      selection.accept(notice);
    },
    (ms, signal) =>
      new Promise((resolve) => {
        retry.push({ ms, resolve });
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
    { projected: (revision) => selection.project(revision) },
  );
  const selection = createSourceSelection(sources, sources.isCurrentNotice);
  function emit(host: string, event: object) {
    writers.get(host)?.enqueue(wire(event));
  }
  const named = { ...record, host: "worker" };
  try {
    sources.reconcile([local]);
    emit("local", { type: "snapshot", sessions: [record] });
    await tick();
    expect(sources.fresh()).toBe(true);
    const snapshot = notices.find((notice) => notice.kind === "fresh");
    expect(snapshot && sources.readSource(snapshot)?.rows[0].rawId).toBe(
      record.id,
    );
    sources.reconcile([local, remote]);
    emit("worker", {
      type: "snapshot",
      sessions: [named, { ...named, id: "gone" }],
    });
    await tick();
    expect(new Set(sources.rows().map((s) => s.id)).size).toBe(3);
    const workerEpoch = sources.generation("worker");
    const localEpoch = sources.generation();
    expect(workerEpoch).toBe(0);
    expect(selection.frame("worker")?.epoch).toBe(workerEpoch);
    writers.get("worker")?.close();
    await tick();
    expect(sources.fresh("worker")).toBe(false);
    const staleEpoch = sources.generation("worker");
    expect(staleEpoch).toBeGreaterThan(workerEpoch);
    expect(selection.frame("worker")).toBeUndefined();
    expect(sources.rows()).toHaveLength(3);
    emit("local", {
      type: "status",
      session: { ...record, status: "completed" },
    });
    expect(retry[0].ms).toBe(1000);
    retry[0].resolve();
    await tick();
    emit("worker", { type: "status", session: { ...named, id: "early" } });
    await tick();
    expect(sources.fresh("worker")).toBe(false);
    expect(sources.rows().map((s) => s.rawId)).not.toContain("early");
    emit("worker", { type: "snapshot", sessions: [named] });
    await tick();
    expect(sources.fresh("worker")).toBe(true);
    expect(sources.generation("worker")).toBe(staleEpoch);
    expect(selection.frame("worker")?.epoch).toBe(staleEpoch);
    expect(sources.generation()).toBe(localEpoch);
    expect(sources.rows().map((s) => s.status)).toEqual([
      "completed",
      "running",
    ]);
    sources.reconcile([local, { ...remote, reachable: false }]);
    expect(sources.fresh("worker")).toBe(false);
    expect(notices.at(-1)).toMatchObject({ kind: "stale", host: "worker" });
    expect(selection.frame("worker")).toBeUndefined();
    expect(selection.rows().map((s) => s.status)).toEqual([
      "completed",
      "running",
    ]);
    sources.reconcile([local, remote]);
    await tick();
    emit("worker", { type: "snapshot", sessions: [named] });
    await tick();
    emit("worker", { type: "status", session: { ...named, host: "other" } });
    await tick();
    expect(sources.fresh("worker")).toBe(false);
    expect(retry[1].ms).toBe(1000);
    sources.reconcile([local]);
    retry[1].resolve();
    await tick();
    expect(sources.views().map((h) => h.name)).toEqual(["local"]);
    expect(sources.rows().map((s) => s.host)).toEqual(["local"]);
    expect(selection.rows().map((s) => s.host)).toEqual(["local"]);
  } finally {
    await sources.close();
  }
  expect(notices.map((notice) => notice.kind)).toContain("retired");
  expect(Array.from({ length: 7 }, (_, i) => reconnectWait(i))).toEqual([
    1000, 2000, 4000, 8000, 16000, 30000, 30000,
  ]);
});

test("discovery is single flight, retains the configuration on failure and ignores a retired probe", async () => {
  const hosts: Host[][] = [];
  const pending: ReturnType<typeof Promise.withResolvers<Host[]>>[] = [];
  const abort = new AbortController();
  const discovery = createHostDiscovery(
    () => {
      const next = Promise.withResolvers<Host[]>();
      pending.push(next);
      return next.promise;
    },
    (h) => hosts.push(h),
    abort.signal,
  );
  try {
    const first = discovery.refresh();
    expect(pending.length).toBe(1);
    pending[0].resolve([local, remote]);
    await first;
    const failed = discovery.refresh();
    pending[1].reject(new Error());
    await failed;
    expect(hosts).toEqual([[local, remote]]);
    const late = discovery.refresh();
    abort.abort();
    pending[2].resolve([local]);
    await late;
    expect(hosts).toHaveLength(1);
  } finally {
    await discovery.close();
  }
});

test("identical conversation and group IDs stay scoped through selection, readers and pending stop", async () => {
  const resumed = {
    ...record,
    id: "next",
    resumedFromSessionId: record.id,
    group,
  };
  const rows = [
    ...(await records("local", [{ ...record, group }, resumed])),
    ...(await records("worker", [
      { ...record, group, host: "worker" },
      { ...resumed, host: "worker" },
    ])),
  ];
  expect(
    groupConversations(rows).map((s) => s.conversationRunIds?.length),
  ).toEqual([2, 2]);
  const entries = listEntries(rows);
  expect(entries).toHaveLength(2);
  const calls: string[][] = [];
  const reader = createTurnReader(
    { kind: "mine" },
    () => {},
    (argv) => {
      calls.push(argv);
      const host = argv.includes("--host") ? "worker" : undefined;
      const snapshot = JSON.stringify({
        host,
        sessionId: argv[2],
        available: true,
        turns: [],
      });
      return Bun.spawn(
        [process.execPath, "-e", `console.log(${JSON.stringify(snapshot)})`],
        { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
      );
    },
  );
  const selected = rows[3];
  reader.inspect(selected, rows);
  for (let n = 0; n < 200 && reader.view?.kind === "loading"; n++)
    await Bun.sleep(5);
  expect(reader.view?.kind).toBe("ready");
  await reader.close();
  expect(calls).toEqual([
    ["sessions", "turns", "same", "--mine", "--host", "worker"],
    ["sessions", "turns", "next", "--watch", "--mine", "--host", "worker"],
  ]);
  const stop = createSessionStop(
    () => selected,
    async () => "accepted",
    () => {},
  );
  stop.open();
  stop.setShown(true);
  stop.confirm();
  await tick();
  expect(stop.canStop(rows[1])).toBe(true);
  expect(stop.canStop(selected)).toBe(false);
  const entry = entries.find(
    (e) => e.kind === "group" && e.group.summary.host === "worker",
  );
  if (entry?.kind !== "group") throw new Error("Missing group");
  const stops: unknown[] = [];
  expect(
    await stopGroup(
      entry.group.key,
      async () => rows,
      async (scope, id) => {
        stops.push([scope, id]);
        return "accepted";
      },
    ),
  ).toBe("Group stop requested.");
  expect(stops).toEqual([
    [{ kind: "dispatcher", id: "desk", host: "worker" }, "next"],
  ]);
});

test("named-host commands preserve action-specific scope and validate tagged receipts", async () => {
  const [session] = await records("worker", [{ ...record, host: "worker" }]);
  expect(watchArgs({ kind: "dispatcher", id: "desk", host: "worker" })).toEqual(
    ["sessions", "watch", "--dispatcher", "desk", "--host", "worker"],
  );
  expect(replyArgs(session, false)).toEqual([
    "dispatch",
    "--session",
    "same",
    "--dispatcher",
    "desk",
    "--detach",
    "--output",
    "json",
    "--host",
    "worker",
  ]);
  const plan = interruptAvailability(
    { ...session, dispatcher: undefined },
    { dispatcher: "desk" },
  );
  if ("reason" in plan) throw new Error(plan.reason);
  expect(interruptArgs({ kind: "mine" }, plan)).toEqual([
    "sessions",
    "send",
    "same",
    "--interrupt",
    "--all",
    "--host",
    "worker",
    "--force",
  ]);
  const json = JSON.stringify({
    host: "worker",
    sessionId: "same",
    messageId: "msg",
    status: "queued",
  });
  expect(parseReceipt(json, "worker")?.sessionId).toBe("same");
  expect(parseReceipt(json, "other")).toBeUndefined();
  expect(parseInterrupt(json, "", 0, "worker")).toMatchObject({
    status: "queued",
  });
  expect(parseInterrupt(json, "", 0, "other")).toHaveProperty("error");
});

test.each(["default", "vim", "emacs"])(
  "%s host bindings yield to explicit assignments",
  (preset) => {
    const normal = resolveMonitorConfig({ preset }).bindings;
    expect(normal.byKey.get("Alt+h")).toBe("hostFilter");
    expect(normal.byKey.get("Alt+o")).toBe("hostOverview");
    const custom = resolveMonitorConfig({
      preset,
      bindings: { search: "Alt+h", help: "Alt+o" },
    }).bindings;
    expect(custom.byKey.get("Alt+h")).toBe("/");
    expect(custom.byKey.get("Alt+o")).toBe("?");
  },
);

test("combined list, host filter and dedicated overview distinguish null telemetry and incompatible protocol", async () => {
  const hosts = parseHosts(
    JSON.stringify({
      schemaVersion: 1,
      capabilities: { generationBoundSessions: true },
      checkedAt: "2026-01-01T00:00:00Z",
      hosts: [
        {
          ...local,
          status: {
            slots: { used: 1, free: null },
            loadPerCore: 0.25,
            freeMemoryBytes: 4000,
          },
        },
        {
          ...remote,
          connection: "open",
          masterGeneration: "gen1",
          description: "Build host",
          labels: ["linux"],
          compatible: false,
          status: null,
        },
        {
          ...remote,
          connection: "open",
          masterGeneration: "gen1",
          name: "offline",
          reachable: false,
          compatible: null,
          status: null,
        },
      ],
    }),
  );
  // Incompatible and unreachable remotes do not start a watch.
  const calls: string[] = [];
  const notices: SourceNotice[] = [];
  const inactive = createHostSources(
    async function* (name) {
      calls.push(name);
      yield { type: "snapshot", sessions: [] };
    },
    (notice) => notices.push(notice),
    async (_ms, signal) => {
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    },
  );
  inactive.reconcile(hosts);
  await tick();
  expect(calls).toEqual(["local"]);
  expect(notices.map((notice) => notice.kind)).toEqual([
    "reset",
    "fresh",
    "stale",
  ]);
  await inactive.close();
  const rows = [
    ...(await records("local", [record])),
    ...(await records("worker", [
      { ...record, host: "worker", target: "remote-target" },
    ])),
  ];
  const ui = createDashboard({ columns: ["host", "harness"] });
  ui.setHosts(hosts.map((h) => ({ ...h, fresh: h.name === "local" })));
  const draw = () => Bun.stripANSI(ui.render(rows, "Synthetic", 124, 20, 0));
  expect(draw()).toMatch(/Host +Harness/i);
  ui.key("hostFilter");
  expect(draw()).not.toContain("remote-target");
  ui.key("hostFilter");
  expect(draw()).toContain("remote-target");
  expect(draw()).toContain("1/2 visible");
  ui.key("hostOverview");
  const page = draw();
  for (const label of [
    "Host overview",
    "reachable · incompatible · watch stale",
    "unreachable · compatibility unknown",
    "Build host · linux",
    "Slots used 1 · free unbounded · load/core 0.25 · free memory (bytes) 4000",
    "Slots used unknown · free unknown · load/core unknown · free memory (bytes) unknown",
  ])
    expect(page).toContain(label);
  ui.key("escape");
  expect(draw()).toContain("1/2 visible");
});

test("remote watch preserves admission timestamps in list and details", async () => {
  const queuedAt = "2026-01-01T00:00:00Z",
    startedAt = "2026-01-01T00:00:05Z",
    finishedAt = "2026-01-01T00:01:00Z";
  for (const [fields, duration] of [
    [{ runStartedAt: null }, undefined],
    [{ runStartedAt: "2026-01-01T00:00:50Z" }, "10s"],
    [{}, "55s"],
  ] as const) {
    const rows = await records("worker", [
      {
        ...record,
        host: "worker",
        status: "interrupted",
        queuedAt,
        startedAt,
        finishedAt,
        ...fields,
      },
    ]);
    expect(rows[0].runStartedAt).toBe(
      "runStartedAt" in fields ? fields.runStartedAt : undefined,
    );
    const ui = createDashboard({ columns: ["host", "started", "duration"] });
    const draw = () =>
      Bun.stripANSI(
        ui.render(rows, "Synthetic", 200, 40, Date.parse(finishedAt)),
      );
    const list = draw();
    ui.key("right");
    const details = draw();
    if (duration) {
      expect(list).toContain(duration);
      expect(details).toContain(`Duration ${duration}`);
    } else {
      expect(details).not.toMatch(/Started|Duration/);
      expect(details).toMatch(/Waited 1m/);
    }
  }
});
