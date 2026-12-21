import { failedJournal } from "./journal-demo.ts";
import { WorkflowDetail } from "./workflow-detail.ts";
import type { WorkflowRun } from "./workflows.ts";

function roundStatus(reviewing: boolean, n: number) {
  if (!reviewing || n === 1) return "completed";
  return n === 2 ? "running" : "pending";
}
export function openWorkflow(run: WorkflowRun) {
  const detail = new WorkflowDetail(run);
  if (!run.demo) return detail;
  detail.inputs = ["issue=142", "base=main"];
  let seq = 0;
  function add(
    path: string,
    kind: string,
    status = "completed",
    parent?: string,
  ) {
    const step = detail.add(path, kind, parent);
    step.status = status;
    step.ms = status === "pending" ? undefined : 38000;
    if (status !== "pending")
      detail.events.push({
        seq: ++seq,
        epoch: 1,
        at: run.startedAt,
        type: "step_started",
        path,
        data: {},
      });
    return step;
  }
  function agent(
    path: string,
    i: number,
    status = "completed",
    parent?: string,
  ) {
    const step = add(path, "agent", status, parent);
    step.sessionId = `sample-step-${i}`;
    step.acpSessionId = `acp-step-${i === 3 ? 1 : i}`;
    step.attempts = 1;
    step.harness = i % 2 ? "codex" : "claude";
    step.note = i % 2 ? "read-only · schema" : "edits";
    return step;
  }
  const reviewing = run.currentStep === "rounds#2.review";
  agent("impl", 0).ms = 100000;
  const loop = add("rounds", "loop", reviewing ? "running" : "completed");
  loop.until = "no open findings";
  loop.max = 3;
  loop.round = reviewing ? 2 : 3;
  loop.reads = ["impl"];
  for (let n = 1; n <= 3; n++) {
    const round = `rounds#${n}`;
    const status = roundStatus(reviewing, n);
    add(round, "round", status, "rounds");
    if (status === "pending") continue;
    agent(`${round}.review`, 2 * n - 1, status, round).continues = "review";
    if (n === 1) sampleCorrection(detail, seq, round, run.startedAt);
    if (n === 1) seq += 3;
    const fix = add(
      `${round}.fix`,
      "agent",
      status === "running" ? "pending" : "completed",
      round,
    );
    fix.harness = "claude";
    fix.continues = "impl";
    fix.when = "open findings";
    fix.reads = ["review"];
    if (n === 1) fix.sessionId = "sample-step-2";
  }
  sampleSpread(run, add);
  if (run.status === "failed") failedJournal(detail);
  detail.follow();
  return detail;
}
function sampleSpread(
  run: WorkflowRun,
  add: (
    p: string,
    k: string,
    s?: string,
    parent?: string,
  ) => import("./workflow-detail.ts").WorkflowStep,
) {
  const verify = add("verify", "spread", run.status);
  verify.note =
    "2 of 3 ok · 1 failed · " +
    (run.status === "failed" ? "all must succeed" : "2 required");
  verify.reads = ["rounds"];
  for (const [i, name] of ["intro.md", "dispatch.md", "index.md"].entries()) {
    const step = add(
      `verify[${i}]`,
      "agent",
      i === 1 ? "failed" : "completed",
      "verify",
    );
    step.item = name;
    step.attempts = i === 1 ? 2 : 1;
  }
  add("publish", "workflow");
  add("publish/summary", "transform", "completed", "publish").reads = [
    "verify",
  ];
}
function sampleCorrection(
  detail: WorkflowDetail,
  seq: number,
  round: string,
  at: string,
) {
  const event = { path: `${round}.review`, epoch: 1, at };
  const sessionId = "sample-step-1",
    requestId = "retry1";
  detail.events.push(
    { ...event, seq: seq + 1, type: "dispatch_finished", data: { sessionId } },
    {
      ...event,
      seq: seq + 2,
      type: "schema_retry",
      data: { requestId, correction: 1 },
    },
    {
      ...event,
      seq: seq + 3,
      type: "dispatch_finished",
      data: { sessionId, requestId },
    },
  );
}
