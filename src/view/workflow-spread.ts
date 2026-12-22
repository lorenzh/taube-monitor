import type { WorkflowDetail, WorkflowStep } from "../state/workflow-detail.ts";
import { graphCapacity } from "../state/workflow-graph.ts";
import { clip, pad, paint, widthOf } from "../terminal-chrome.ts";
import { box, centered, edge, stepMark, stepName } from "./workflow-box.ts";

function rails(width: number, centers: number[], join: boolean) {
  const middle = Math.floor(width / 2);
  const [left, right, other, stem] = join ? "└┘┴┬" : "┌┐┬┴";
  if (centers.length === 1) return `${" ".repeat(middle)}│`;
  const start = centers[0],
    end = centers[centers.length - 1];
  const cells = Array<string>(end + 1).fill("─");
  cells.fill(" ", 0, start);
  for (const column of centers) cells[column] = other;
  cells[start] = left;
  cells[end] = right;
  cells[middle] = centers.includes(middle) ? "┼" : stem;
  return paint(cells.join(""), "edge");
}

function summary(step: WorkflowStep, all: WorkflowStep[]) {
  const total = all.length;
  const ok = all.filter((s) => s.status === "completed").length;
  const running = all.filter((s) => s.status === "running").length;
  const failed = all.filter((s) => s.status === "failed").length;
  const parts = [`join · ${ok} of ${total} ok`];
  if (running) parts.push(`${running} running`);
  if (failed) parts.push(`${failed} failed`);
  if (step.minOk !== undefined) parts.push(`${step.minOk} required`);
  return parts.join(" · ");
}
function strip(
  all: WorkflowStep[],
  first: number,
  size: number,
  width: number,
) {
  const marks = all.map(
    (s, i) =>
      (i === first ? "[" : "") +
      stepMark(s) +
      (i === first + size - 1 ? "]" : ""),
  );
  const text = marks.join(" ");
  if (widthOf(text) <= width) return text;
  const start = Math.max(0, first - Math.floor(width / 5));
  return (
    (start ? "… " : "") +
    marks.slice(start, start + Math.floor((width - 6) / 2)).join(" ") +
    " …"
  );
}

function layout(width: number, total: number) {
  const size = Math.min(total, graphCapacity(width + 4));
  const gap = size === 5 ? 3 : 2;
  const margin = total > size ? 6 : 0;
  const cell = Math.min(
    18,
    Math.floor((width - margin * 2 - gap * (size - 1)) / size),
  );
  const start = Math.floor((width - cell * size - gap * (size - 1)) / 2);
  const centers = Array.from(
    { length: size },
    (_, i) => start + i * (cell + gap) + Math.floor(cell / 2),
  );
  return { size, gap, cell, start, centers };
}
function firstIndex(
  detail: WorkflowDetail,
  step: WorkflowStep,
  all: WorkflowStep[],
  size: number,
) {
  const selected = all.findIndex((s) => s.path === detail.selected);
  if (selected < 0) return 0;
  const saved = detail.window?.path === step.path ? detail.window.first : 0;
  return Math.max(selected - size + 1, Math.min(selected, saved));
}
export function spreadRows(
  detail: WorkflowDetail,
  step: WorkflowStep,
  width: number,
  now: number,
) {
  const all = step.children.flatMap((p) => detail.steps.get(p) ?? []);
  const { size, gap, cell, start, centers } = layout(width, all.length);
  const first = firstIndex(detail, step, all, size);
  const after = all.length - first - size;
  const columns = all.slice(first, first + size).map((s) =>
    box(s, {
      width: cell,
      selected: detail.selected,
      now,
      top: true,
      bottom: true,
      element: true,
    }),
  );
  const limit = detail.run.concurrency;
  let label = `${stepName(step)} · spread over ${all.length}`;
  if (limit) label += ` · at most ${limit} at once`;
  const header = spreadLabel(step, label, width);
  const lines = [
    step.path === detail.selected
      ? paint(centered(clip(label, width), width), "focus")
      : header,
    rails(width, centers, false),
  ];
  for (let i = 0; i < 4; i++) {
    const left = i === 2 && first ? `◀ ${first} ` : "";
    const right = i === 2 && after ? ` ${after} ▶` : "";
    const boxes = columns.map((c) => c[i]).join(" ".repeat(gap));
    lines.push(
      " ".repeat(Math.max(0, start - widthOf(left))) +
        paint(left, "accent") +
        boxes +
        paint(right, "accent"),
    );
  }
  lines.push(rails(width, centers, true));
  const status = size < all.length ? strip(all, first, size, width) : "";
  lines.push(...joinRows(step, summary(step, all), status, width));
  return lines;
}

function spreadLabel(step: WorkflowStep, label: string, width: number) {
  if (widthOf(label) + 2 <= Math.floor(width / 2))
    return edge(step, width, label);
  return paint(centered(clip(label, width), width), "value");
}
function joinRows(
  step: WorkflowStep,
  label: string,
  status: string,
  width: number,
) {
  const joined = spreadLabel(step, label, width);
  if (!status) return [joined];
  const middle = Math.floor(width / 2);
  if (widthOf(status) + 1 < middle && joined.startsWith(" ".repeat(middle)))
    return [pad(status, middle) + joined.slice(middle)];
  return [centered(status, width), joined];
}
