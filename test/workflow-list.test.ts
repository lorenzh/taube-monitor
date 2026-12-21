import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { createDashboard } from "../src/dashboard.ts";
import { projectSession } from "../src/monitor.ts";
import type { WorkflowRun } from "../src/state/workflows.ts";
import {
  applyWorkflowLine,
  stopWorkflow,
  watchWorkflows,
} from "../src/taube/workflows.ts";

const run = {
  runId: "run-1",
  dispatcher: "run-1",
  ownerDispatcher: "desk",
  status: "running",
  startedAt: "2026-01-02T10:00:00Z",
  workflow: { name: "review-fix" },
  observedHarnesses: ["codex", "claude"],
  journalEpoch: 2,
  maxDispatches: 50,
  current: { path: "rounds#2.review", round: { n: 2, max: 3 } },
  totals: { dispatches: 4 },
};
const snapshot = { type: "snapshot", version: 1, runs: [run] };
const session = {
  id: "one",
  target: "codex",
  status: "completed",
  acpSessionId: "same",
};
const members = ["impl", "rounds#2.review"].map((step, i) =>
  projectSession(
    { ...session, id: `step-${i}` },
    {
      workflow: { runId: run.runId, step },
      resumedFromSessionId: i ? "step-0" : undefined,
    },
  ),
);
const sessions = [
  ...members,
  { ...session, acpSessionId: "standalone" },
  {
    ...session,
    id: "group",
    group: { id: "parser", label: "lint", index: 1, size: 1 },
  },
];

test("workflow v1 accepts additive statuses, advances past unknown lines and removes runs", () => {
  const runs = new Map<string, WorkflowRun>();
  const update = (patch: object) =>
    applyWorkflowLine(runs, {
      version: 1,
      type: "run",
      run: { ...run, ...patch },
    });
  expect(applyWorkflowLine(runs, snapshot)).toBe(true);
  expect(runs.get(run.runId)?.progress).toBe("round 2/3 · 4/50");
  expect(update({ status: "paused" })).toBe(true);
  expect(applyWorkflowLine(runs, { version: 1, type: "future" })).toBe(false);
  update({ current: { path: "verify", spread: { done: 3, total: 4 } } });
  expect(runs.get(run.runId)?.progress).toBe("verify 3/4 · 4/50");
  update({ status: "failed", limit: "maxDispatches" });
  expect(runs.get(run.runId)?.progress).toBe("limit maxDispatches 50");
  update({ status: "completed" });
  expect(runs.get(run.runId)?.progress).toBe("4 dispatches");
  expect(
    applyWorkflowLine(runs, { version: 1, type: "removed", runId: run.runId }),
  ).toBe(true);
  expect(runs.size).toBe(0);
});

test("folding, search, filters, reused sessions and navigation coexist with groups", () => {
  const runs = new Map<string, WorkflowRun>();
  applyWorkflowLine(runs, snapshot);
  const ui = createDashboard();
  const draw = () =>
    Bun.stripANSI(ui.render(sessions, "Live", 124, 28, Date.now()));
  expect(draw()).not.toContain("⧉");
  ui.setWorkflows([...runs.values()]);
  const frame = draw();
  for (const part of [
    "⧉ review-fix",
    "DISPATCHER",
    "TARGET CWD",
    "round 2/3 · 4/50",
    "rounds#2.review",
    "continues impl",
    "1 workflow · 4 sessions",
    "standalone",
    "parser",
  ])
    expect(frame).toContain(part);
  ui.key("home");
  ui.key("left");
  expect(draw()).not.toContain("rounds#2.review");
  expect(draw()).toContain("4 sessions");
  ui.key("workflowFilter");
  expect(draw()).not.toContain("standalone");
  ui.key("c");
  expect(draw()).not.toContain("rounds#2.review");
  ui.key("right");
  ui.key("enter");
  expect(draw()).toContain("Tree");
  ui.key("left");
  expect(draw()).toContain("Tree");
  ui.key("escape");
  expect(ui.inspectedWorkflow()?.workflow?.runId).toBe(run.runId);
  ui.key("down");
  ui.key("enter");
  expect(ui.inspectedSessionId()).toBe("step-0");
  ui.key("left");
  ui.key("viewFilter");
  expect(draw()).not.toContain("parser");
  ui.key("viewFilter");
  expect(draw()).not.toContain("⧉");
  expect(draw()).toContain("standalone");
  ui.key("c");
  ui.key("/");
  ui.key("text:review-fix");
  ui.key("enter");
  expect(draw()).toContain("⧉");
  expect(draw()).not.toContain("standalone");
  ui.key("c");
  const [first] = runs.values();
  const fresh = createDashboard();
  fresh.setWorkflows([{ ...first, status: "completed" }]);
  expect(
    Bun.stripANSI(fresh.render(sessions, "Live", 124, 28, Date.now())),
  ).not.toContain("rounds#2.review");
  fresh.key("f");
  expect(
    Bun.stripANSI(fresh.render(sessions, "Live", 124, 28, Date.now())),
  ).not.toContain("⧉");
});

test.skipIf(process.platform === "win32")(
  "watch is scoped and stop is bound to the displayed epoch",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "workflow-monitor-"));
    const env = {
      PATH: [home, process.env.PATH].join(delimiter),
      LOSOFT_TAUBE_HOME: home,
    };
    const abort = new AbortController();
    try {
      await writeFile(
        join(home, "taube"),
        `#!${process.execPath}
import {appendFileSync} from "node:fs";
const args=process.argv.slice(2);
appendFileSync(process.env.LOSOFT_TAUBE_HOME+"/calls",JSON.stringify(args)+"\\n");
console.log(JSON.stringify(args[1]==="watch"?${JSON.stringify(snapshot)}:{stopping:true}));
if(args[1]==="watch")await Bun.sleep(20000);`,
        { mode: 0o755 },
      );
      const received = Promise.withResolvers<WorkflowRun>();
      const watch = watchWorkflows(
        ["--dispatcher", "desk"],
        env,
        abort.signal,
        (runs) => received.resolve(runs[0]),
      );
      const current = await received.promise;
      expect(await stopWorkflow(current, env, abort.signal)).toBe("accepted");
      abort.abort();
      await watch;
      expect(
        (await readFile(join(home, "calls"), "utf8"))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line)),
      ).toEqual([
        ["workflow", "watch", "--dispatcher", "desk"],
        ["workflow", "stop", run.runId, "--epoch", "2"],
      ]);
    } finally {
      abort.abort();
      await rm(home, { recursive: true, force: true });
    }
  },
);
