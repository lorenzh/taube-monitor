import type {
  WorkflowDetail,
  WorkflowEvent,
  WorkflowStep,
} from "../state/workflow-detail.ts";
import { isObject } from "./values.ts";
import { count, parseRun, text } from "./workflows.ts";

function execution(
  detail: WorkflowDetail,
  path: string,
  kind?: string,
  parent?: string,
): WorkflowStep {
  const existing = detail.steps.get(path);
  if (existing) return existing;
  const owner =
    (parent && path.startsWith(parent) && path !== parent
      ? parent
      : undefined) ?? path.match(/^(.+)(?:[./][\w-]+|\[\d+\]|#\d+)$/)?.[1];
  if (owner && owner !== path && !detail.steps.has(owner))
    execution(detail, owner);
  const start = path.lastIndexOf("/") + 1;
  const definition = detail.steps.get(
    path.slice(0, start) + path.slice(start).replace(/#\d+|\[\d+\]/g, ""),
  );
  let inferred = definition?.kind;
  if (path.endsWith("]")) inferred = "agent";
  if (/#\d+$/.test(path)) inferred = "round";
  const step = detail.add(path, kind ?? inferred ?? "agent", owner);
  if (definition && step.kind !== "round") {
    const { when, reads, continues, until, max, minOk } = definition;
    Object.assign(step, { when, reads, continues, until, max, minOk });
  }
  return step;
}

// A live snapshot lists only elements already started. Reserve paths for
// pending elements in index order without trusting an unbounded wire count.
function elements(detail: WorkflowDetail, step: WorkflowStep, total: unknown) {
  const n = count(total);
  if (n === undefined || n > 4096) return;
  for (let i = 0; i < n; i++)
    detail.add(`${step.path}[${i}]`, "agent", step.path);
}

// Round executions contain only the steps reached so far. The static loop
// children retain the plan, including conditional steps still to come.
function planRound(
  detail: WorkflowDetail,
  loop: WorkflowStep,
  round: WorkflowStep,
) {
  const planned: string[] = [];
  for (const path of loop.children) {
    const template = detail.steps.get(path);
    if (!template || template.kind === "round") continue;
    const scoped = round.path + path.slice(loop.path.length);
    planned.push(execution(detail, scoped, template.kind, round.path).path);
  }
  round.children = [...new Set([...planned, ...round.children])];
}
function planLoops(detail: WorkflowDetail, loop: WorkflowStep) {
  for (const path of loop.children) {
    const child = detail.steps.get(path);
    if (child?.kind === "round") planRound(detail, loop, child);
  }
}
function structure(step: WorkflowStep, node: Record<string, unknown>) {
  Object.assign(step, {
    kind: text(node.kind) ?? step.kind,
    when: text(node.when),
    continues: text(node.continues),
    until: text(node.until),
    max: count(node.max),
    minOk: count(node.minOk),
    reads: Array.isArray(node.reads)
      ? node.reads.flatMap((r) => text(r) ?? [])
      : [],
  });
}
function tree(detail: WorkflowDetail, nodes: unknown, replay = false) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!isObject(node)) continue;
    const path = text(node.path);
    if (!path) continue;
    // Executions include the round number even when the wire parent is the loop.
    const parent = path.match(/^(.+#\d+)\.[\w-]+$/)?.[1] ?? text(node.parent);
    const step = execution(detail, path, text(node.kind), parent);
    if (!replay) step.status = text(node.status) ?? "pending";
    structure(step, node);
    if (step.kind === "spread") elements(detail, step, node.itemCount);
    tree(detail, node.children, replay);
    if (step.kind === "loop") planLoops(detail, step);
  }
}

function eventOf(value: unknown, runId: string): WorkflowEvent | undefined {
  if (
    !isObject(value) ||
    value.v !== 1 ||
    value.runId !== runId ||
    !isObject(value.data)
  )
    return;
  const seq = count(value.seq),
    epoch = count(value.epoch),
    at = text(value.at),
    type = text(value.type);
  if (seq === undefined || epoch === undefined || !at || !type) return;
  return { seq, epoch, at, type, path: text(value.path), data: value.data };
}

function dispatch(step: WorkflowStep, { type, data }: WorkflowEvent) {
  if (type === "dispatch_started") {
    step.attempts++;
    step.harness = text(data.target);
    step.note = [
      data.readOnly ? "read-only" : "edits",
      data.schema ? "schema" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (type === "dispatch_finished") {
    step.sessionId = text(data.sessionId) ?? step.sessionId;
    step.acpSessionId = text(data.acpSessionId) ?? step.acpSessionId;
    step.harness = text(data.harness) ?? step.harness;
    step.failure = text(data.failure);
    step.ms = count(data.ms);
  }
}

function spread(
  detail: WorkflowDetail,
  path: string,
  { type, data }: WorkflowEvent,
) {
  if (type === "spread_started")
    elements(detail, execution(detail, path, "spread"), data.total);
  if (type === "spread_joined") {
    const step = execution(detail, path);
    const ok = count(data.ok) ?? 0,
      errors = count(data.errors) ?? 0;
    step.note =
      ok +
      " of " +
      (ok + errors) +
      " ok · " +
      errors +
      " failed · " +
      (step.minOk === undefined
        ? "all must succeed"
        : `${step.minOk} required`);
  }
  if (type === "spread_element_started" && isObject(data.item))
    execution(detail, path).item =
      (text(data.item.type) ?? "item") +
      " · " +
      (count(data.item.bytes) ?? 0) +
      " bytes";
}
function updateRound(
  detail: WorkflowDetail,
  path: string,
  { type, at, data }: WorkflowEvent,
) {
  const n = count(data.round);
  if (n === undefined) return;
  const loop = execution(detail, path, "loop");
  loop.round = n;
  loop.max ??= count(data.max);
  const round = execution(detail, `${path}#${n}`, "round", path);
  planRound(detail, loop, round);
  round.status = type === "round_finished" ? "completed" : "running";
  if (type === "round_started") round.startedAt = at;
  else if (round.startedAt)
    round.ms = Date.parse(at) - Date.parse(round.startedAt);
}
function applyStep(
  detail: WorkflowDetail,
  event: WorkflowEvent,
  historical: boolean,
) {
  const { path, type, data, at } = event;
  if (!path) return;
  if (type === "round_started" || type === "round_finished") {
    updateRound(detail, path, event);
    return;
  }
  spread(detail, path, event);
  if (!type.startsWith("step_") && !type.startsWith("dispatch_")) return;
  const step = execution(detail, path);
  dispatch(step, event);
  if (type === "step_started") {
    step.startedAt = at;
    if (!historical) step.status = "running";
  }
  if (type === "step_finished") {
    step.ms = count(data.ms);
    if (!historical) step.status = text(data.status) ?? step.status;
  }
}

function append(detail: WorkflowDetail, event: WorkflowEvent) {
  if (event.seq <= (detail.events.at(-1)?.seq ?? -1)) return;
  detail.events.push(event);
  const { data, type } = event;
  if (type === "structure_checked") tree(detail, data.nodes, true);
  if (type === "run_started" && Array.isArray(data.inputs)) {
    detail.inputs = data.inputs
      .filter(isObject)
      .map((input) => `${text(input.name) ?? "?"}=${text(input.type) ?? "?"}`);
  }
  applyStep(detail, event, event.seq <= detail.throughSeq);
}

export function applyDetailLine(detail: WorkflowDetail, line: unknown) {
  if (!isObject(line) || line.version !== 1) return false;
  const id = detail.run.runId;
  if (line.type === "run") {
    const run = parseRun(line.run);
    if (run?.runId !== id) return false;
    detail.run = run;
    return true;
  }
  if (line.type === "event") {
    const event = eventOf(line.event, id);
    if (!event) return false;
    append(detail, event);
    return true;
  }
  if (line.runId !== id) return false;
  if (line.type === "tree" && Array.isArray(line.nodes)) {
    detail.throughSeq = count(line.throughSeq) ?? 0;
    tree(detail, line.nodes);
    return true;
  }
  const status = line.type === "end" && text(line.status);
  if (!status) return false;
  if (detail.run.status === "running")
    detail.run = { ...detail.run, status, currentStep: undefined };
  return true;
}
