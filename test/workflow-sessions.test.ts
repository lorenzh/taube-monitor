import { expect, test } from "bun:test";
import { createDashboard } from "../src/dashboard.ts";
import { scopedId, scopeSession } from "../src/hosts.ts";
import { resolveMonitorConfig } from "../src/monitor-config.ts";
import type { MonitorSession } from "../src/state/session.ts";
import { sampleWorkflows } from "../src/state/workflows.ts";
import { createTurnReader } from "../src/turns.ts";

const now = Date.now();
const run = sampleWorkflows(now)[0];
const sessions: MonitorSession[] = [
  "impl",
  "rounds#1.review",
  "rounds#1.fix",
  "rounds#2.review",
].map((step, i) => ({
  id: `sample-step-${i}`,
  acpSessionId: i === 3 ? "one" : String(i),
  workflow: { runId: run.runId, step },
  dispatcher: run.runId,
  resumedFromSessionId: i === 3 ? "sample-step-1" : undefined,
  target: "codex",
  startedAt: new Date(now - 60000 * (4 - i)).toISOString(),
  status: i === 3 ? "running" : "completed",
}));
sessions[1].acpSessionId = "one";
function setup(preset = "default", members = sessions) {
  const options = resolveMonitorConfig({ preset });
  const ui = createDashboard(options);
  ui.setWorkflows([run]);
  const reader = createTurnReader({ kind: "demo" }, () => {});
  function draw(width = 124, height = 60) {
    reader.inspect(ui.inspectedSession(), members);
    return Bun.stripANSI(
      ui.render(members, "Live", width, height, now, reader.view),
    );
  }
  draw();
  ui.key("home");
  return { ui, draw, options };
}

test.each(["Tree", "Graph"])(
  "%s restores its original path after linked session navigation",
  (view) => {
    const { ui, draw } = setup();
    ui.key("enter");
    if (view === "Graph") ui.key("switchView");
    draw();
    ui.key("enter");
    const frame = draw();
    for (const part of [
      "Workflow review-fix › rounds#2.review › Session details",
      "rounds#2.review · continues round 1",
      "workflow review-fix",
      "· rounds#1.review",
      "· schema correction",
      "· rounds#2.review",
      "← back to review-fix",
      "⇧←/⇧→ step",
    ])
      expect(frame).toContain(part);
    expect(ui.inspectedWorkflow()).toBeUndefined();
    ui.key("nextsession");
    expect(ui.inspectedSessionId()).toBe("sample-step-3");
    ui.key("previoussession");
    expect(ui.inspectedSessionId()).toBe("sample-step-2");
    expect(draw(78, 24)).toContain("rounds#1.fix");
    ui.key("previoussession");
    const prior = draw();
    expect(prior).toContain("› rounds#1.review ›");
    expect(prior).toContain("Review the diff again.");
    ui.key("left");
    expect(ui.inspectedSessionId()).toBeUndefined();
    expect(draw()).toContain(`[${view}]`);
    expect(ui.workflowDetail()?.selected).toBe("rounds#2.review");
  },
);

test.each([
  ["default", "g"],
  ["vim", "o"],
])(
  "%s opens the run from a list session and reveals its folded round",
  (preset, key) => {
    const { ui, draw, options } = setup(preset);
    ui.key("down");
    ui.key("down");
    ui.key("enter");
    const frame = draw();
    expect(frame).toContain("Workflow review-fix › rounds#1.review");
    expect(frame).toContain(`${key} workflow`);
    if (preset === "vim") expect(options.bindings.byKey.get("g")).toBe("home");
    ui.key(options.bindings.byKey.get(key) ?? "");
    expect(draw()).toContain("[Tree]");
    expect(ui.workflowDetail()?.selected).toBe("rounds#1.review");
    expect(
      ui
        .workflowDetail()
        ?.visible()
        .some((s) => s.path === "rounds#1.review"),
    ).toBe(true);
  },
);

test("execution order wins over list order and skips missing sessions without wrapping", () => {
  const members = sessions
    .filter((_, i) => i !== 2)
    .map((s, i) =>
      scopeSession("local", {
        ...s,
        startedAt: new Date(now - i * 1000).toISOString(),
      }),
    );
  const { ui, draw } = setup("default", members);
  expect(draw(160)).toContain("continues rounds#1.review");
  ui.key("enter");
  ui.key("enter");
  expect(draw()).toContain("rounds#2.review · continues round 1");
  expect(ui.inspectedSessionId()).toBe(scopedId("local", "sample-step-3"));
  ui.key("previoussession");
  expect(ui.inspectedSessionId()).toBe(scopedId("local", "sample-step-1"));
  ui.key("previoussession");
  ui.key("previoussession");
  expect(ui.inspectedSessionId()).toBe(scopedId("local", "sample-step-0"));
  ui.key("escape");
  expect(draw()).toContain("[Tree]");
  ui.key("end");
  ui.key("enter");
  expect(ui.inspectedSessionId()).toBeUndefined();
});

test("two steps sharing a session focus their own prompts in a long conversation", () => {
  const { ui } = setup("default", sessions.slice(0, 2));
  ui.key("enter");
  const detail = ui.workflowDetail();
  if (!detail) throw Error("workflow not open");
  const path = "rounds#2.review";
  const step = detail.steps.get(path);
  if (!step) throw Error("missing second review");
  const sessionId = "sample-step-1";
  step.sessionId = sessionId;
  detail.events.push({
    seq: 100,
    epoch: 1,
    at: run.startedAt,
    type: "dispatch_finished",
    path,
    data: { sessionId },
  });
  ui.key("enter");
  const transcript = {
    kind: "ready" as const,
    sessionId,
    turns: Array.from({ length: 25 }, (_, i) => ({
      number: i + 1,
      prompt: `question ${i + 1}?`,
      response: "ok",
      status: "completed",
      startedAt: run.startedAt,
      finishedAt: run.startedAt,
      stopReason: null,
    })),
  };
  const draw = () =>
    Bun.stripANSI(
      ui.render(sessions.slice(0, 2), "Live", 110, 23, now, transcript),
    );
  expect(draw()).toContain("question 3?");
  ui.key("previoussession");
  expect(draw()).toContain("question 1?");
  ui.key("nextsession");
  expect(draw()).toContain("question 3?");
});
