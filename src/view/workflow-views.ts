import type { WorkflowDetail } from "../state/workflow-detail.ts";
import { clip } from "../terminal-chrome.ts";
export function workflowGraph(
  detail: WorkflowDetail,
  width: number,
  height: number,
) {
  return [...detail.steps.values()]
    .slice(0, height)
    .map((step) => `${step.path} ← ${step.reads.join(", ")}`)
    .map((line) => clip(line, width));
}
export function workflowJournal(
  detail: WorkflowDetail,
  width: number,
  height: number,
) {
  return detail.events
    .slice(-height)
    .map((e) => clip(`${e.seq} ${e.type} ${e.path ?? ""}`, width));
}
