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
