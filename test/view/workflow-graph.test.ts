import { expect, test } from "bun:test";
import { openWorkflow } from "../../src/state/workflow-demo.ts";
import { WorkflowDetail } from "../../src/state/workflow-detail.ts";
import { sampleWorkflows } from "../../src/state/workflows.ts";
import { applyDetailLine } from "../../src/taube/workflow-projection.ts";
import { stripAnsi, widthOf } from "../../src/terminal-chrome.ts";
import { workflowFrame } from "../../src/view/workflow-page.ts";

const now = Date.now();
const run = sampleWorkflows(now)[0];
function draw(detail: WorkflowDetail, width = 124, height = 39) {
  const frame = stripAnsi(
    workflowFrame(detail, {
      width,
      height,
      now,
      source: "Live",
      key: () => "t",
    }),
  );
  const rows = frame.split("\n");
  expect(rows).toHaveLength(height);
  for (const row of rows) expect(widthOf(row), row).toBe(width);
  return frame;
}
function spread() {
  const detail = new WorkflowDetail({
    ...run,
    currentStep: "extract[4]",
    concurrency: 3,
  });
  detail.key("switchView");
  const status = [
    "completed",
    "completed",
    "completed",
    "completed",
    "running",
    "running",
    "completed",
    "failed",
    "completed",
  ];
  applyDetailLine(detail, {
    type: "tree",
    version: 1,
    throughSeq: 12,
    runId: run.runId,
    nodes: [
      { path: "discover", kind: "agent", status: "completed" },
      {
        path: "extract",
        kind: "spread",
        itemCount: 12,
        minOk: 9,
        status: "running",
        reads: ["discover"],
        children: status.map((s, i) => ({
          path: `extract[${i}]`,
          parent: "extract",
          status: s,
          kind: "agent",
        })),
      },
      { path: "claims", kind: "transform", status: "pending" },
      { path: "report", kind: "transform", status: "skipped", when: "open" },
    ],
  });
  return detail;
}

test("spread keeps selected element visible with bracketed statuses, fan-out and join", () => {
  const detail = spread();
  for (const [width, first, last] of [
    [124, 2, 6],
    [110, 2, 5],
    [78, 3, 5],
  ]) {
    const frame = draw(detail, width);
    expect(frame).toContain(`elements ${first}–${last} of 12`);
    expect(frame).toContain(`◀ ${first}`);
    expect(frame).toContain(`${11 - last} ▶`);
    expect(frame).toContain("join · 6 of 12");
    expect(frame).toContain("$discover");
    expect(frame).toContain("║ ● [4]");
    expect(frame).toContain("┌┄");
    expect(frame).toContain("┆");
    expect(frame).toContain("report · skipped");
    const line = frame.split("\n").find((s) => s.includes("║ ● [4]"));
    expect(line?.match(/\[\d+\]/g)).toHaveLength(last - first + 1);
  }
  const wide = draw(detail);
  expect(wide).toContain("✓ ✓ [✓ ✓ ● ● ✓] ✗ ✓ ○ ○ ○");
  expect(wide).toContain("at most 3 at once");
  expect(wide).toContain("9 required");
  detail.key("right");
  expect(draw(detail)).toContain("elements 2–6 of 12");
  for (let i = 0; i < 8; i++) {
    detail.key("right");
    draw(detail);
  }
  expect(detail.selected).toBe("extract[11]");
  expect(draw(detail)).toContain("elements 7–11 of 12");
  detail.key("down");
  expect(detail.selected).toBe("claims");
});

test("loop navigates past folded rounds and exposes dependencies, nested workflows and value previews", () => {
  const detail = openWorkflow(run);
  detail.key("switchView");
  const graph = draw(detail);
  for (const text of [
    "rounds · round 2 of 3",
    "until: no open findings",
    "◀─────┐",
    "$impl",
    "$review",
    "continues impl",
    "╔═",
    "▼",
  ])
    expect(graph).toContain(text);
  detail.key("left");
  expect(detail.selected).toBe("rounds#1.review");
  expect(draw(detail, 78, 22)).toContain("║ ✓ review");
  detail.key("right");
  expect(detail.selected).toBe("rounds#2.review");
  detail.key("down");
  expect(detail.selected).toBe("rounds#2.fix");
  expect(draw(detail, 78, 20)).toContain("║ ○ fix");
  detail.key("end");
  expect(detail.selected).toBe("publish/summary");
  detail.value = { path: "publish/summary", preview: "sample preview" };
  const nested = draw(detail, 78, 21);
  expect(nested).toContain("publish · workflow");
  expect(nested).toContain("║ ✓ summary");
  expect(nested).toContain("sample preview");
});

test("a narrow viewport clips values and never breaks a terminal row", () => {
  const detail = spread();
  const element = detail.steps.get("extract[4]");
  if (element) element.item = "🧪文\n\x1b[31m".repeat(12);
  for (const width of [24, 28, 32, 35, 38, 42, 49, 55, 78, 100, 110, 120, 124])
    draw(detail, width, 24);
});

test("snapshot shows an unexecuted conditional sibling beside an executed step in the same round", () => {
  const detail = new WorkflowDetail({ ...run, currentStep: "rounds#2.review" });
  detail.key("switchView");
  applyDetailLine(detail, {
    version: 1,
    type: "tree",
    runId: run.runId,
    nodes: [
      {
        path: "rounds",
        kind: "loop",
        max: 3,
        status: "running",
        until: "no open findings",
        children: [
          {
            path: "rounds.review",
            kind: "agent",
            parent: "rounds",
            status: "pending",
          },
          {
            path: "rounds.fix",
            kind: "agent",
            parent: "rounds",
            status: "pending",
            when: "open",
            continues: "impl",
            reads: ["review"],
          },
          {
            path: "rounds#2.review",
            kind: "agent",
            parent: "rounds",
            status: "running",
          },
        ],
      },
    ],
  });
  const frame = draw(detail);
  for (const text of [
    "rounds · round 2 of 3",
    "● review",
    "$review",
    "○ fix · when open",
    "continues impl",
  ])
    expect(frame).toContain(text);
  detail.key("down");
  expect(detail.selected).toBe("rounds#2.fix");
});

test("three branches join around the selected failed attempt", () => {
  const detail = openWorkflow(sampleWorkflows(now)[2]);
  detail.key("switchView");
  const frame = draw(detail);
  expect(frame).toContain("verify · spread over 3");
  expect(frame).toContain("║ ✗ [1]");
  expect(frame).toContain("║ 2 attempts");
  expect(frame).toContain("join · 2 of 3 ok");
  expect(frame).not.toContain("elements ");
  detail.key("left");
  expect(detail.selected).toBe("verify[0]");
  detail.key("left");
  expect(detail.selected).toBe("verify[0]");
});
