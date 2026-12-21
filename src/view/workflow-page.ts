import type { GroupEntry } from "../state/session-groups.ts";
import { clean, clip } from "../terminal-chrome.ts";

// The list owns the return position. Only display data enters this view.
export function workflowFrame(
  group: GroupEntry,
  width: number,
  height: number,
) {
  const run = group.workflow;
  const lines = [
    `⧉ ${group.name} · ${group.summary.status}`,
    `Tree · ${run?.progress}`,
    run?.currentStep ?? "",
    ...group.members.map(
      (s) => `  ${s.workflow?.step} · ${s.target} · ${s.status}`,
    ),
  ];
  return [...lines.slice(0, height - 1), "← Back"]
    .map((line) => clip(clean(line), width))
    .join("\n");
}
