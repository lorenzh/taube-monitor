import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { createDashboard } from "../src/dashboard.ts";
import { openWorkflow } from "../src/state/workflow-demo.ts";
import { WorkflowDetail } from "../src/state/workflow-detail.ts";
import { sampleWorkflows } from "../src/state/workflows.ts";
import { workflowReader } from "../src/taube/workflow-detail.ts";
import { applyDetailLine } from "../src/taube/workflow-projection.ts";
import { widthOf } from "../src/terminal-chrome.ts";
import { workflowFrame } from "../src/view/workflow-page.ts";

const now = Date.now();
const samples = sampleWorkflows(now);
function render(detail: WorkflowDetail, width = 124, height = 28) {
  const frame = Bun.stripANSI(
    workflowFrame(detail, {
      width,
      height,
      now,
      source: "Live",
      key: () => "t",
    }),
  );
  const lines = frame.split("\n");
  expect(lines).toHaveLength(height);
  expect(lines.every((line) => widthOf(line) === width)).toBe(true);
  return frame;
}

test("view, folds and exact path survive resizing and row reorder", () => {
  const ui = createDashboard();
  ui.setWorkflows(samples);
  ui.render([], "Live", 124, 30, now);
  ui.key("home");
  ui.key("enter");
  const detail = ui.workflowDetail();
  expect(detail?.selected).toBe("rounds#2.review");
  ui.key("left");
  ui.key("left");
  expect(detail?.visible().some((s) => s.path === "rounds#2.review")).toBe(
    false,
  );
  ui.key("right");
  ui.key("down");
  for (const view of ["Graph", "Journal", "Tree"]) {
    ui.key("switchView");
    for (const width of [78, 110, 124]) {
      expect(ui.render([], "Live", width, 23, now)).toContain(`[${view}]`);
      expect(detail?.selected).toBe("rounds#2.review");
    }
  }
  ui.setWorkflows([
    samples[1],
    {
      ...samples[0],
      status: "completed",
      finishedAt: new Date(now).toISOString(),
    },
  ]);
  ui.render([], "Live", 110, 23, now);
  ui.key("escape");
  expect(ui.workflowDetail()).toBeUndefined();
  expect(ui.inspectedWorkflow()?.workflow?.runId).toBe("demo-1");
});

test("failure, spread and nested workflow appear without a session reader", () => {
  const failed = openWorkflow(samples[2]);
  expect(failed.selected).toBe("verify[1]");
  const frame = render(failed);
  for (const part of [
    "Limit maxDispatches",
    "2 attempts",
    "2 of 3 ok",
    "dispatch.md",
    "round 3",
    "summary",
  ])
    expect(frame).toContain(part);
  expect(render(failed, 78, 18)).toContain("verify[1]");
});

test("a tree snapshot wins over historical events, new rounds follow until manually moved", () => {
  const detail = new WorkflowDetail({ ...samples[0], demo: false });
  const runId = detail.run.runId;
  const step = {
    path: "rounds.review",
    kind: "agent",
    parent: "rounds",
    status: "pending",
  };
  applyDetailLine(detail, {
    version: 1,
    type: "tree",
    runId,
    throughSeq: 4,
    nodes: [
      {
        path: "rounds",
        kind: "loop",
        status: "running",
        children: [
          step,
          { ...step, path: "rounds#1.review", status: "completed" },
        ],
      },
    ],
  });
  function event(seq: number, type: string, path: string, data: object = {}) {
    applyDetailLine(detail, {
      version: 1,
      type: "event",
      event: {
        v: 1,
        runId,
        seq,
        epoch: 1,
        at: detail.run.startedAt,
        path,
        type,
        data,
      },
    });
  }
  event(1, "round_started", "rounds", { round: 1 });
  event(2, "step_started", "rounds#1.review");
  event(3, "dispatch_started", "rounds#1.review", {
    target: "codex",
    readOnly: true,
  });
  event(3, "dispatch_started", "rounds#1.review");
  event(4, "round_finished", "rounds", { round: 1 });
  expect(detail.steps.get("rounds#1.review")?.attempts).toBe(1);
  expect(detail.steps.get("rounds#1.review")?.status).toBe("completed");
  event(5, "round_started", "rounds", { round: 2 });
  event(6, "step_started", "rounds#2.review");
  event(7, "dispatch_finished", "rounds#2.review", {
    sessionId: "session",
    harness: "codex",
  });
  const frame = render(detail);
  expect(frame).toContain("Session session");
  expect(detail.visible().map((s) => s.path)).toEqual([
    "rounds",
    "rounds#1",
    "rounds#2",
    "rounds#2.review",
  ]);
  detail.key("home");
  detail.run.currentStep = "rounds#2";
  render(detail);
  expect(detail.selected).toBe("rounds");
});

test("200 steps keep the header fixed while paging and jumping", () => {
  const detail = new WorkflowDetail({ ...samples[3], demo: false });
  for (let i = 0; i < 200; i++)
    detail.add(`result${i}`, "transform").status = "completed";
  const first = render(detail, 110);
  detail.key("end");
  const last = render(detail, 110);
  expect(last).toContain("result199");
  expect(last.split("\n").slice(0, 6)).toEqual(first.split("\n").slice(0, 6));
  detail.key("pageup");
  expect(detail.selected).toBe(`result${199 - detail.pageSize}`);
});

test.skipIf(process.platform === "win32")(
  "finished replay reads a scoped journal once and values only on demand",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "workflow-detail-"));
    const detail = new WorkflowDetail({ ...samples[3], demo: false });
    const ready = Promise.withResolvers<void>(),
      value = Promise.withResolvers<void>();
    const reader = workflowReader(
      ["--dispatcher", "desk"],
      {
        PATH: [home, process.env.PATH].join(delimiter),
        LOSOFT_TAUBE_HOME: home,
      },
      () => {
        if (detail.steps.size) ready.resolve();
        if (detail.value) value.resolve();
      },
    );
    try {
      await writeFile(
        join(home, "taube"),
        `#!${process.execPath}
import {appendFileSync} from "node:fs";
const args=process.argv.slice(2);
appendFileSync(process.env.LOSOFT_TAUBE_HOME+"/calls",args.join(" ")+"\\n");
const runId="demo-4";
console.log(JSON.stringify(args[1]==="watch"?{version:1,type:"tree",runId,throughSeq:2,nodes:[{path:"answer",kind:"transform",status:"completed"}]}:{runId,values:{answer:"abc".repeat(9000),other:"secret"}}));
`,
        { mode: 0o755 },
      );
      reader.sync(detail);
      await ready.promise;
      expect(render(detail)).toContain("answer");
      expect(await readFile(join(home, "calls"), "utf8")).toBe(
        "workflow watch --id demo-4 --dispatcher desk\n",
      );
      reader.value(detail);
      await value.promise;
      expect(detail.value?.preview).toHaveLength(400);
      expect(detail.value?.preview).not.toContain("secret");
      expect(await readFile(join(home, "calls"), "utf8")).toEndWith(
        "workflow status demo-4 --values\n",
      );
    } finally {
      await reader.close();
      await rm(home, { recursive: true, force: true });
    }
  },
);

test("an older list frame cannot reopen a finished detail stream", () => {
  const ui = createDashboard();
  const run = { ...samples[0], demo: false, epoch: 1 };
  ui.setWorkflows([run]);
  ui.render([], "Live", 124, 30, now);
  ui.key("home");
  ui.key("enter");
  const detail = ui.workflowDetail();
  if (!detail) throw Error("Expected an open workflow");
  applyDetailLine(detail, {
    version: 1,
    type: "end",
    runId: run.runId,
    status: "completed",
  });
  ui.setWorkflows([{ ...run }]);
  ui.render([], "Live", 124, 30, now);
  expect(ui.workflowDetail()?.run.status).toBe("completed");
  ui.setWorkflows([{ ...run, epoch: 2 }]);
  ui.render([], "Live", 124, 30, now);
  expect(ui.workflowDetail()?.run.status).toBe("running");
});
