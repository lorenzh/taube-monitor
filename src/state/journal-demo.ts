import type { WorkflowDetail } from "./workflow-detail.ts";

export function failedJournal(detail: WorkflowDetail) {
  detail.events.length = 0;
  const start = Date.parse(detail.run.startedAt);
  function add(
    offset: number,
    type: string,
    path?: string,
    data: Record<string, unknown> = {},
  ) {
    detail.events.push({
      seq: detail.events.length + 1,
      epoch: 1,
      at: new Date(start + offset * 1000).toISOString(),
      type,
      path,
      data,
    });
  }
  const item = "verify[1]";
  add(0, "run_started", undefined, { inputs: detail.inputs });
  add(0, "dispatch_started", "impl", {
    target: "claude",
    requestId: "d0001",
    readOnly: true,
    schema: true,
  });
  add(16, "step_finished", "impl", {
    status: "completed",
    ms: 16000,
    result: { count: 4 },
  });
  add(16, "spread_started", "verify", { total: 3 });
  for (const index of [0, 1, 2])
    add(16, "dispatch_started", `verify[${index}]`, {
      target: "claude",
      requestId: `d000${index + 2}`,
    });
  add(25, "dispatch_finished", item, {
    status: "failed",
    failure: "transport_closed",
    promptDelivered: false,
    ms: 9000,
  });
  add(25, "retry", item, { retry: 1 });
  add(25, "dispatch_started", item, { target: "claude", requestId: "d0005" });
  add(27, "step_finished", "verify[0]", { status: "completed", ms: 11000 });
  add(28, "step_finished", "verify[2]", { status: "completed", ms: 12000 });
  add(62, "dispatch_finished", item, {
    status: "failed",
    failure: "adapter_exited",
    promptDelivered: true,
    ms: 37000,
  });
  add(62, "spread_joined", "verify", { ok: 2, errors: 1 });
  add(62, "step_finished", "verify", { status: "failed", ms: 46000 });
  add(62, "limit_reached", "verify", { limit: "maxDispatches" });
  add(62, "run_finished", undefined, { status: "failed" });
}
