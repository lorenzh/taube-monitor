// Exercise both workflow readers through a synthetic PATH executable.
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { WorkflowDetail } from "../../src/state/workflow-detail.ts";
import { workflowReader } from "../../src/taube/workflow-detail.ts";
import { parseRun, watchWorkflows } from "../../src/taube/workflows.ts";

const scope = ["--dispatcher", "desk"];
const run = {
  runId: "synthetic-run",
  status: "running",
  startedAt: "2026-01-02T10:00:00Z",
  workflow: { name: "check" },
  totals: { dispatches: 1 },
};
function runningDetail() {
  const summary = parseRun(run);
  if (!summary) throw Error("Invalid synthetic run");
  return new WorkflowDetail(summary);
}

const tree = { version: 1, type: "tree", runId: run.runId, nodes: [] };
const event = {
  version: 1,
  type: "event",
  event: {
    v: 1,
    runId: run.runId,
    seq: 1,
    epoch: 1,
    at: run.startedAt,
    type: "dispatch_started",
    path: "check",
    data: {},
  },
};
const bad = ["{broken", { version: 2, type: "snapshot", runs: [] }, null];

type Attempt = { lines: unknown[]; exit?: number };
async function fixture(...attempts: Attempt[]) {
  const home = await mkdtemp(join(tmpdir(), "workflow-watch-"));
  const file = join(home, "calls");
  await writeFile(
    join(home, "taube"),
    `#!${process.execPath}
import { appendFileSync, readFileSync } from "node:fs";
const file = process.env.LOSOFT_TAUBE_HOME + "/calls";
const calls = readFileSync(file, "utf8").split("\\n").length - 1;
appendFileSync(file, JSON.stringify({args: process.argv.slice(2), pid: process.pid, at: Date.now()}) + "\\n");
const attempt = ${JSON.stringify(attempts)}[calls];
if (!attempt) process.exit(2);
for (const line of attempt.lines) console.log(typeof line === "string" ? line : JSON.stringify(line));
if (attempt.exit === undefined) await Bun.sleep(20000);
process.exit(attempt.exit);
`,
    { mode: 0o755 },
  );
  await writeFile(file, "");
  return {
    env: {
      PATH: [home, process.env.PATH].join(delimiter),
      LOSOFT_TAUBE_HOME: home,
    },
    async calls() {
      const data = await readFile(file, "utf8");
      return data
        .trim()
        .split("\n")
        .map((line): { args: string[]; pid: number; at: number } =>
          JSON.parse(line),
        );
    },
    remove: () => rm(home, { recursive: true, force: true }),
  };
}

async function until(ready: () => boolean) {
  const deadline = Date.now() + 4500;
  while (!ready()) {
    if (Date.now() > deadline)
      throw Error("Timed out waiting for workflow update");
    await Bun.sleep(10);
  }
}

const unix = test.skipIf(process.platform === "win32");
unix(
  "list skips a bad line, reconnects after EOF and reaps the active child on abort",
  async () => {
    const snapshot = { version: 1, type: "snapshot", runs: [run] };
    const change = {
      version: 1,
      type: "run",
      run: { ...run, status: "paused" },
    };
    const cli = await fixture(
      { lines: [snapshot, ...bad, change], exit: 0 },
      { lines: [], exit: 1 },
      { lines: [{ ...snapshot, runs: [{ ...run, runId: "next" }] }] },
    );
    const controller = new AbortController();
    const updates: string[][] = [];
    const job = watchWorkflows(scope, cli.env, controller.signal, (runs) => {
      updates.push(runs.map((r) => `${r.runId} ${r.status}`));
    });
    try {
      await until(() => updates.at(-1)?.[0] === "next running");
      controller.abort();
      await job;
      expect(updates).toEqual([
        ["synthetic-run running"],
        ["synthetic-run paused"],
        ["next running"],
      ]);
      const calls = await cli.calls();
      expect(calls.map((c) => c.args)).toEqual(
        Array(3).fill(["workflow", "watch", ...scope]),
      );
      expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(950);
      expect(calls[2].at - calls[1].at).toBeGreaterThanOrEqual(1950);
      for (const { pid } of calls) expect(() => process.kill(pid, 0)).toThrow();
    } finally {
      controller.abort();
      await job;
      await cli.remove();
    }
  },
);

unix(
  "detail skips bad lines, resumes after failure and closes during backoff",
  async () => {
    const cli = await fixture(
      { lines: [tree, ...bad, event], exit: 1 },
      {
        lines: [
          tree,
          event,
          { ...event, event: { ...event.event, seq: 2, type: "step_started" } },
        ],
        exit: 0,
      },
    );
    const detail = runningDetail();
    const frames: [number, string | undefined][] = [];
    const reader = workflowReader(scope, cli.env, () => {
      frames.push([detail.events.length, detail.notice]);
    });
    try {
      reader.sync(detail);
      await until(() => detail.events.length === 2 && !!detail.notice);
      const closing = Date.now();
      await reader.close();
      expect(Date.now() - closing).toBeLessThan(1000);
      expect(frames).toContainEqual([1, "Workflow stream unavailable"]);
      expect(frames).toContainEqual([2, undefined]);
      expect(detail.steps.get("check")?.attempts).toBe(1);
      const calls = await cli.calls();
      expect(calls.map((c) => c.args)).toEqual(
        Array(2).fill(["workflow", "watch", "--id", run.runId, ...scope]),
      );
      expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(950);
    } finally {
      await reader.close();
      await cli.remove();
    }
  },
);

unix(
  "unrecognized output does not enable retries for either command",
  async () => {
    const rejected = {
      lines: [...bad, { version: 1, type: "unknown" }],
      exit: 2,
    };
    const cli = await fixture(rejected, rejected);
    const detail = runningDetail();
    const controller = new AbortController();
    const reader = workflowReader(scope, cli.env, () => {});
    const job = watchWorkflows(scope, cli.env, controller.signal, () => {});
    try {
      reader.sync(detail);
      await until(() => !!detail.notice);
      await job;
      await Bun.sleep(1100);
      expect(await cli.calls()).toHaveLength(2);
    } finally {
      controller.abort();
      await job;
      await reader.close();
      await cli.remove();
    }
  },
);

unix(
  "switching details reaps the old watch and a terminal replay ends once",
  async () => {
    const end = {
      version: 1,
      type: "end",
      runId: run.runId,
      status: "completed",
    };
    const cli = await fixture(
      { lines: [event] },
      { lines: [tree, ...bad, end], exit: 0 },
    );
    const reader = workflowReader(scope, cli.env, () => {});
    const first = runningDetail();
    const next = runningDetail();
    try {
      reader.sync(first);
      await until(() => first.events.length === 1);
      reader.sync(next);
      await until(() => next.run.status === "completed");
      await Bun.sleep(1100);
      expect(next.notice).toBeUndefined();
      expect(first.notice).toBeUndefined();
      const calls = await cli.calls();
      expect(calls).toHaveLength(2);
      for (const { pid } of calls) expect(() => process.kill(pid, 0)).toThrow();
    } finally {
      await reader.close();
      await cli.remove();
    }
  },
);
