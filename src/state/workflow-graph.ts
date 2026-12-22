import type { WorkflowDetail, WorkflowStep } from "./workflow-detail.ts";

export function graphCapacity(width: number) {
  if (width >= 120) return 5;
  if (width >= 100) return 4;
  return Math.max(1, Math.min(3, Math.floor((width - 10) / 12)));
}

export type SpreadWindow = {
  path: string;
  first: number;
  size: number;
  total: number;
};

export function graphWindow(detail: WorkflowDetail, width: number) {
  const selected = detail.steps.get(detail.selected ?? "");
  const parent = detail.steps.get(selected?.parent ?? "");
  if (!parent || !selected || parent.kind !== "spread") return;
  const total = parent.children.length;
  const size = Math.min(total, graphCapacity(width));
  const index = parent.children.indexOf(selected.path);
  const old = detail.window;
  const middle = index - Math.floor(size / 2);
  let first = Math.max(0, Math.min(total - size, middle));
  if (old?.path === parent.path && old.size === size)
    first = Math.max(index - size + 1, Math.min(index, old.first));
  return { path: parent.path, first, size, total };
}

function neighbor(
  detail: WorkflowDetail,
  step: WorkflowStep,
  direction: number,
) {
  let branch: WorkflowStep | undefined = step;
  while (branch?.parent) {
    const parent: WorkflowStep | undefined = detail.steps.get(branch.parent);
    if (!parent) return;
    if (parent.kind === "spread" || branch.kind === "round") {
      const siblings = parent.children.filter(
        (p) => detail.steps.get(p)?.kind === branch?.kind,
      );
      const next = siblings[siblings.indexOf(branch.path) + direction];
      if (!next) return;
      return (
        detail.steps.get(next + step.path.slice(branch.path.length)) ??
        detail.steps.get(next)
      );
    }
    branch = parent;
  }
}

// Treat a fan-out as one horizontal row. Round navigation ignores Tree folds.
export function graphMove(detail: WorkflowDetail, key: string) {
  const current = detail.steps.get(detail.selected ?? "");
  if (!current) return;
  if (key === "left" || key === "right")
    return neighbor(detail, current, key === "left" ? -1 : 1);
  const rows = detail.visible(true).filter((s) => {
    const parent = detail.steps.get(s.parent ?? "");
    if (parent?.kind !== "spread") return true;
    if (current.parent === parent.path) return s === current;
    return s.path === parent.children[0];
  });
  const index = rows.indexOf(current);
  const page = Math.max(1, Math.floor(detail.pageSize / 5));
  const jumps: Record<string, number> = {
    home: 0,
    end: rows.length - 1,
    up: index - 1,
    down: index + 1,
    pageup: index - page,
    pagedown: index + page,
  };
  if (Object.hasOwn(jumps, key))
    return rows[Math.max(0, Math.min(rows.length - 1, jumps[key]))];
}
