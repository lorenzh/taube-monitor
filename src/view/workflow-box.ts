import { duration } from "../session-presentation.ts";
import type { WorkflowStep } from "../state/workflow-detail.ts";
import {
  clean,
  clip,
  pad,
  paint,
  type Tone,
  widthOf,
} from "../terminal-chrome.ts";

export function mark(status: string) {
  switch (status) {
    case "completed":
      return "✓";
    case "running":
      return "●";
    case "failed":
    case "interrupted":
      return "✗";
    case "skipped":
      return "–";
    default:
      return "○";
  }
}
function tone(status: string): Tone {
  if (
    status === "completed" ||
    status === "running" ||
    status === "failed" ||
    status === "interrupted"
  )
    return status;
  return "edge";
}
export function stepMark(step: WorkflowStep) {
  return paint(mark(step.status), tone(step.status));
}
export function stepName(step: WorkflowStep) {
  return clean(step.path.replace(/^.*[./]/, "").replace(/^.*(\[\d+\])$/, "$1"));
}
function label(step: WorkflowStep, element: boolean) {
  const name = stepName(step);
  if (step.status === "skipped")
    return `${name} · skipped${step.when ? ` · when ${step.when}` : ""}`;
  if (element) return [name, step.item].filter(Boolean).join(" ");
  if (step.when) return `${name} · when ${step.when}`;
  if (step.kind === "agent") return name;
  return `${name} · ${step.kind}`;
}
function note(step: WorkflowStep, now: number) {
  if (step.attempts > 1) return `${step.attempts} attempts`;
  if (step.continues && (!step.harness || step.status === "pending"))
    return `continues ${step.continues}`;
  const ms =
    step.ms ?? (step.startedAt ? now - Date.parse(step.startedAt) : undefined);
  const elapsed = ms === undefined ? "" : duration(ms);
  if (step.kind !== "agent" && !step.note) return "";
  const mode = step.note?.split(" · ")[0];
  const parts = [step.harness, mode === "edits" ? "" : mode, elapsed];
  if (step.status === "running" && !step.harness)
    return `running ${elapsed}`.trim();
  return parts.filter(Boolean).join(" · ");
}

export type BoxOptions = {
  width: number;
  selected?: string;
  now: number;
  top: boolean;
  bottom: boolean;
  element?: boolean;
};
export function box(step: WorkflowStep, options: BoxOptions) {
  const { width, selected, now, top, bottom, element = false } = options;
  const active = selected === step.path;
  const planned = step.status === "pending" || step.status === "skipped";
  const single = planned ? "┌┄┐└┘┆┴┬" : "┌─┐└┘│┴┬";
  const [tl, h, tr, bl, br, v, up, down] = active ? "╔═╗╚╝║╧╤" : single;
  const edge = (s: string) => paint(s, active ? "accent" : "edge");
  const center = Math.floor(width / 2);
  const border = (a: string, b: string, joint: string) =>
    edge(a + h.repeat(center - 1) + joint + h.repeat(width - center - 2) + b);
  const space = width - 4;
  const title = clip(clean(label(step, element)), space - 2);
  const first = `${stepMark(step)} ${planned ? paint(title, "edge") : title}`;
  const row = (text: string) => `${edge(v)} ${pad(text, space)} ${edge(v)}`;
  const rows = [border(tl, tr, top ? up : h), row(first)];
  const second = note(step, now);
  if (second || element)
    rows.push(
      row(paint(clip(clean(second), space), planned ? "edge" : "harness")),
    );
  rows.push(border(bl, br, bottom ? down : h));
  return rows;
}

export function centered(text: string, width: number) {
  return (
    " ".repeat(Math.max(0, Math.floor((width - widthOf(text)) / 2))) + text
  );
}
export function edge(step: WorkflowStep, width: number, label = "") {
  const center = Math.floor(width / 2);
  const glyph =
    step.status === "pending" || step.status === "skipped" ? "┆" : "│";
  const value = label ? ` ${clean(label)}` : "";
  return (
    " ".repeat(center) +
    paint(glyph, "edge") +
    paint(clip(value, width - center - 1), "value")
  );
}
