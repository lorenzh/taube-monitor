import { duration } from "../session-presentation.ts";
import type { WorkflowDetail, WorkflowStep } from "../state/workflow-detail.ts";
import {
  clean,
  clip,
  footerLine,
  pad,
  paint,
  rule,
  sectionRule,
  terminalFrame,
  widthOf,
} from "../terminal-chrome.ts";
import { mark } from "./workflow-box.ts";
import { graphCount, workflowGraph } from "./workflow-graph.ts";
import { workflowJournal } from "./workflow-journal.ts";

function gauge(n: number, max: number | undefined, width: number) {
  if (!max || !width) return "";
  const used = Math.min(width, Math.max(0, Math.round((n / max) * width)));
  return ` ${"━".repeat(used)}${"┄".repeat(width - used)}`;
}
function header(
  detail: WorkflowDetail,
  width: number,
  now: number,
  short: boolean,
) {
  const r = detail.run;
  const elapsed =
    r.status === "running"
      ? now - Date.parse(r.startedAt)
      : (r.ms ?? Date.parse(r.finishedAt ?? "") - Date.parse(r.startedAt));
  const status =
    mark(r.status) +
    " " +
    r.status +
    "   Step " +
    (r.currentStep ?? r.failedPath ?? "—") +
    "   Duration " +
    duration(elapsed);
  if (short) return [`${r.name} · ${status}`];
  const lines = identity(detail, width);
  let size = width >= 96 ? 11 : 0;
  if (width >= 116) size = 18;
  const time = r.runTimeout
    ? "   Time " +
      duration(elapsed) +
      " / " +
      duration(r.runTimeout * 1000) +
      gauge(elapsed / 1000, r.runTimeout, size)
    : "";
  lines.push(
    "Status " +
      status +
      "   Started " +
      r.startedAt.slice(11, 19) +
      (r.finishedAt ? `   Ended ${r.finishedAt.slice(11, 19)}` : ""),
    "Dispatches " +
      r.dispatches +
      "/" +
      (r.maxDispatches ?? "—") +
      gauge(r.dispatches, r.maxDispatches, size) +
      time +
      "   Retries " +
      (r.retries ?? "—") +
      "   Corrections " +
      (r.corrections ?? "—"),
  );
  return lines;
}

function description(step: WorkflowStep) {
  const notes = [
    step.when && `when ${step.when}`,
    step.continues && `continues ${step.continues}`,
    step.until && `until ${step.until}`,
    step.item,
    step.note,
  ];
  if (step.kind === "loop" && step.max)
    notes.unshift(`round ${step.round ?? 0} of ${step.max}`);
  return notes.filter(Boolean).join(" · ");
}
function stepLine(
  detail: WorkflowDetail,
  step: WorkflowStep,
  width: number,
  now: number,
) {
  const selected = detail.selected === step.path;
  let fold = "  ";
  if (step.children.length) fold = detail.folded(step) ? "▸ " : "▾ ";
  const prefix =
    (selected ? "› " : "  ") +
    "  ".repeat(Math.min(8, step.path.match(/[.#/[]/g)?.length ?? 0)) +
    fold +
    mark(step.status) +
    " ";
  const name = step.path
    .replace(/^.*#(\d+)$/, "round $1")
    .replace(/^.*[./]/, "")
    .replace(/^.*(\[\d+\])$/, "$1");
  const ms =
    step.ms ?? (step.startedAt ? now - Date.parse(step.startedAt) : undefined);
  const time = ms === undefined ? "" : duration(ms);
  const dispatches = step.attempts === 1 ? "dispatch" : "dispatches";
  const count = step.attempts ? `${step.attempts} ${dispatches}` : "";
  const line =
    width < 96
      ? prefix +
        clip(step.path, Math.max(5, width - widthOf(prefix + time) - 2)) +
        "  " +
        time +
        "   " +
        description(step)
      : pad(prefix + name, 26) +
        pad(step.kind, 12) +
        pad(step.harness ?? "", 10) +
        pad(time, 10) +
        (count ? pad(count, 16) : "") +
        description(step);
  const shown = clip(clean(line), width);
  return selected ? paint(shown, "focus") : shown;
}
function inspector(detail: WorkflowDetail, step: WorkflowStep) {
  if (detail.value?.path === step.path) return detail.value.preview;
  if (step.status === "failed" || step.path === detail.run.failedPath)
    return [
      step.failure,
      detail.run.error,
      `${step.attempts} attempts`,
      detail.run.limit && `Limit ${detail.run.limit}`,
    ]
      .filter(Boolean)
      .join(" · ");
  return [
    step.sessionId && `Session ${step.sessionId}`,
    step.harness,
    step.acpSessionId,
    description(step),
  ]
    .filter(Boolean)
    .join(" · ");
}
function tree(
  detail: WorkflowDetail,
  width: number,
  height: number,
  now: number,
) {
  const rows = detail.visible();
  const index = rows.findIndex((s) => s.path === detail.selected);
  const step = rows[index];
  if (!step) return [detail.notice ?? "Waiting for workflow steps…"];
  const count = Math.max(1, height - (height >= 4 ? 2 : 0));
  detail.pageSize = count;
  const first = Math.max(
    0,
    Math.min(rows.length - count, index - Math.floor(count / 2)),
  );
  const lines = rows
    .slice(first, first + count)
    .map((s) => stepLine(detail, s, width, now));
  if (height >= 4) {
    while (lines.length < count) lines.push("");
    lines.push(
      sectionRule(step.path, "", width),
      clip(clean(inspector(detail, step)), width),
    );
  }
  return lines;
}

type Options = {
  width: number;
  height: number;
  now: number;
  source: string;
  message?: string;
  key: (name: "switchView" | "workflowValue" | "workflowStop") => string;
};
export function workflowFrame(detail: WorkflowDetail, options: Options) {
  detail.follow();
  const { width, height, now, source, key } = options;
  const { inside, row, framed, bottom } = terminalFrame(width, height);
  const lines = framed
    ? [
        rule("TAUBE MONITOR", source, width),
        rule("Workflow details", detail.run.name, width, true),
      ]
    : [];
  if (height >= 6)
    lines.push(
      ...header(detail, inside, now, height < 20).map((s) =>
        row(clip(clean(s), inside)),
      ),
    );
  lines.push(row(workflowSection(detail, inside, key)));
  const h = Math.max(0, height - lines.length - (framed ? 2 : 1));
  const renderer = {
    Tree: tree,
    Graph: workflowGraph,
    Journal: workflowJournal,
  }[detail.view];
  if (detail.view === "Graph") detail.pageSize = h;
  const body = renderer(detail, inside, h, now);
  lines.push(...body.slice(0, h).map(row));
  while (lines.length < height - (framed ? 2 : 1)) lines.push(row(""));
  if (framed) lines.push(bottom());
  const hints = workflowHints(detail, key);
  lines.push(footerLine(options.message ?? detail.notice ?? hints, width));
  return lines
    .slice(0, height)
    .map((line) => pad(line, width))
    .join("\n");
}
function identity(detail: WorkflowDetail, width: number) {
  const r = detail.run;
  const inputs = detail.inputs.join(" ") || "—";
  const lines =
    width >= 116
      ? [
          pad(clip(`Run       ${r.runId}`, 46), 48) +
            "Caller host  " +
            (r.callerHost ?? "—"),
          pad(clip(`Workflow  ${r.name}  ${r.file ?? ""}`, 46), 48) +
            "Dispatcher   " +
            r.dispatcher,
          pad(clip(`Inputs    ${inputs}`, 46), 48) +
            "Project      " +
            (r.cwd ?? "—"),
          "",
        ]
      : [
          "Run " +
            r.runId +
            " · " +
            r.name +
            " · " +
            inputs +
            "   Caller " +
            (r.callerHost ?? "—") +
            " · Dispatcher " +
            r.dispatcher,
        ];
  return lines;
}

function journalSummary(detail: WorkflowDetail) {
  const j = detail.journal;
  return `${j.rows(detail.events).length} events · ${j.filter ?? "all"}${j.cursor === undefined ? "" : " · paused"}`;
}

function workflowSection(
  detail: WorkflowDetail,
  inside: number,
  key: Options["key"],
) {
  const tabs =
    ["Tree", "Graph", "Journal"]
      .map((t) => (t === detail.view ? `[${t}]` : t))
      .join("  ") +
    "   " +
    key("switchView");
  const steps = detail.visible(true).filter((s) => s.kind !== "round");
  const done = steps.filter((s) => s.status === "completed").length;
  const isJournal = detail.view === "Journal";
  const summary = isJournal
    ? journalSummary(detail)
    : `${done} of ${steps.length} done`;
  const count =
    detail.view === "Graph" ? graphCount(detail, summary, inside) : summary;
  return inside < 55
    ? clip(tabs, inside)
    : sectionRule(
        isJournal ? "Journal" : "Steps",
        clip(count, Math.max(0, inside - widthOf(tabs) - 14)),
        inside,
        tabs,
      );
}
function workflowHints(detail: WorkflowDetail, key: Options["key"]) {
  return detail.view === "Journal"
    ? `Esc Back  ↑↓ Line  Enter Step  f Filter  End Latest  ${key("switchView")} View`
    : (detail.view === "Graph"
        ? `Esc Back  ↑↓ Step  ←→ ${detail.window ? "Element" : "Branch"}  Enter Details  `
        : "Esc Back  ↑↓ Select  ←→ Fold  ") +
        key("switchView") +
        " View  " +
        key("workflowValue") +
        " Value" +
        (detail.run.status === "running"
          ? `  ${key("workflowStop")} Stop`
          : "") +
        "  ? Help";
}
