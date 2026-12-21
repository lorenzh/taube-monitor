import { expect, test } from "bun:test";
import { openWorkflow } from "../src/state/workflow-demo.ts";
import { WorkflowDetail } from "../src/state/workflow-detail.ts";
import { sampleWorkflows } from "../src/state/workflows.ts";
import { applyDetailLine } from "../src/taube/workflow-projection.ts";
import { widthOf } from "../src/terminal-chrome.ts";
import { workflowFrame } from "../src/view/workflow-page.ts";

const now = Date.now();
function frame(d: WorkflowDetail, width = 124) {
  const result = Bun.stripANSI(
    workflowFrame(d, {
      width,
      height: 32,
      now,
      source: "Live",
      key: () => "t",
    }),
  );
  expect(result.split("\n").every((row) => widthOf(row) === width)).toBe(true);
  return result;
}
test("failed delivery, retry and adapter failure appear in journal order", () => {
  const d = openWorkflow(sampleWorkflows(now)[2]);
  d.key("switchView");
  d.key("switchView");
  const wide = frame(d);
  expect(wide).toContain("transport closed before the prompt was delivered");
  expect(wide).toContain("not delivered, so sent again");
  expect(wide.indexOf("adapter exited")).toBeGreaterThan(
    wide.indexOf("sent again"),
  );
  const narrow = frame(d, 78);
  expect(narrow).toContain("retry 1");
  expect(narrow).not.toContain("not delivered");
  d.key("f");
  expect(frame(d)).toContain("events · verify[1]");
  expect(frame(d)).not.toContain("verify[2]");
  d.key("f");
  expect(frame(d)).toContain("verify[2]");
  d.key("home");
  d.key("down");
  d.key("enter");
  expect(d.view).toBe("Graph");
  expect(d.selected).toBe("impl");
  frame(d, 78);
  expect(d.selected).toBe("impl");
});

test("replayed and live events keep attribution, pause and follow independently", () => {
  const d = new WorkflowDetail(sampleWorkflows(now)[0]);
  d.view = "Journal";
  d.add("review", "agent");
  const emit = (
    seq: number,
    type: string,
    path: string,
    data: object = {},
    epoch = 1,
  ) =>
    applyDetailLine(d, {
      version: 1,
      type: "event",
      event: {
        v: 1,
        runId: d.run.runId,
        seq,
        epoch,
        at: new Date(now).toISOString(),
        type,
        path,
        data,
      },
    });
  emit(1, "dispatch_finished", "review", {
    promptDelivered: false,
    status: "failed",
  });
  emit(2, "dispatch_finished", "other", {
    promptDelivered: true,
    status: "failed",
  });
  emit(3, "retry", "review", { retry: 1 });
  emit(4, "schema_retry", "other", { correction: 2 });
  emit(4, "schema_retry", "other", { correction: 2 });
  expect(frame(d)).toContain("schema correction 2");
  expect(d.events).toHaveLength(4);
  expect(frame(d)).toContain("not delivered");
  d.key("up");
  emit(5, "retry", "review", { retry: 2 }, 2);
  emit(6, "opaque", "review", { sourceType: "future_event" });
  expect(d.journal.cursor).toBe(2);
  expect(frame(d)).toContain("paused");
  expect(frame(d)).toContain("delivery unknown");
  expect(frame(d)).toContain("future_event");
  d.key("end");
  expect(d.journal.cursor).toBeUndefined();
  d.key("enter");
  expect(String(d.view)).toBe("Tree");
  expect(d.selected).toBe("review");
});

test("a 10000 event journal only indexes appended rows on scroll", () => {
  const d = new WorkflowDetail(sampleWorkflows(now)[0]);
  d.view = "Journal";
  d.selected = "selected";
  for (let i = 0; i < 10000; i++)
    d.events.push({
      seq: i,
      epoch: 1,
      at: d.run.startedAt,
      path: i % 2 ? "selected" : "other",
      type: "step_started",
      data: {},
    });
  d.key("f");
  const rows = d.journal.rows(d.events);
  expect(rows).toHaveLength(5000);
  for (let i = 0; i < 1000; i++) d.key("up");
  expect(d.journal.rows(d.events)).toBe(rows);
  expect(d.journal.cursor).toBe(3999);
  expect(frame(d, 78)).toContain("5000 events");
});
