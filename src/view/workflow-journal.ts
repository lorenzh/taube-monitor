import type {
  WorkflowDetail,
  WorkflowEvent,
} from "../state/workflow-detail.ts";
import {
  clean,
  clip,
  pad,
  paint,
  selectionMarker,
} from "../terminal-chrome.ts";

function text(v: unknown) {
  if (typeof v === "number" || typeof v === "string") return clean(String(v));
  return "";
}
function duration(ms: unknown) {
  if (typeof ms !== "number") return "";
  const seconds = Math.round(ms / 1000);
  return seconds < 60
    ? `${seconds}s`
    : Math.floor(seconds / 60) +
        "m " +
        String(seconds % 60).padStart(2, "0") +
        "s";
}
function summary(value: unknown) {
  if (!value || typeof value !== "object") return "";
  if ("count" in value) return `${text(value.count)} items`;
  if ("type" in value) return text(value.type);
  return "";
}
function outcome(d: Record<string, unknown>) {
  const status = text(d.status);
  let mark = status;
  if (status === "completed") mark = "✓";
  if (status === "failed") mark = "✗";
  const reason = text(d.failure).replaceAll("_", " ");
  const note =
    d.promptDelivered === false ? "before the prompt was delivered" : "";
  return [
    [mark, duration(d.ms)].filter(Boolean).join(" "),
    [reason, note, summary(d.result)].filter(Boolean).join(" "),
  ];
}
function label(detail: WorkflowDetail, event: WorkflowEvent) {
  const { data: d, type, path } = event;
  switch (type) {
    case "run_started":
      return [
        "run started",
        Array.isArray(d.inputs) ? `${d.inputs.length} inputs` : "",
      ];
    case "run_finished":
      return [`run ${text(d.status)}`];
    case "dispatch_started":
      return [
        "dispatch",
        [
          text(d.requestId),
          text(d.target),
          d.readOnly && "read-only",
          d.schema && "schema",
        ]
          .filter(Boolean)
          .join(" · "),
      ];
    case "dispatch_finished":
    case "step_finished":
      return outcome(d);
    case "retry":
      return [`retry ${text(d.retry)}`, detail.journal.retryCause(event.seq)];
    case "schema_retry":
      return [`schema correction ${text(d.correction)}`];
    case "follow_up":
      return [
        "follow-up → " +
          (detail.steps.get(path ?? "")?.continues ?? text(d.sessionId)),
      ];
    case "round_started":
      return [`round ${text(d.round)}`];
    case "round_finished":
      return [`until ${d.until === true}`];
    case "spread_started":
      return ["spread", `${text(d.total)} elements`];
    case "spread_element_started":
      return [`item ${text(d.index)}`, summary(d.item)];
    case "spread_joined":
      return ["joined", `${text(d.ok)} ok · ${text(d.errors)} failed`];
    case "limit_reached":
      return ["limit reached", text(d.limit)];
    case "opaque":
      return [text(d.sourceType) || "unknown event"];
    default:
      return [clean(type).replaceAll("_", " ")];
  }
}
function clock(at: string) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return date.toTimeString().slice(0, 8);
}

export function workflowJournal(
  detail: WorkflowDetail,
  width: number,
  height: number,
) {
  detail.pageSize = Math.max(height, 1);
  const journal = detail.journal;
  const rows = journal.rows(detail.events);
  if (!rows.length) return ["No events yet"];
  const pos = journal.cursor ?? rows.length - 1;
  const start = Math.max(
    0,
    Math.min(pos - Math.floor(height / 2), rows.length - height),
  );
  const visible = rows.slice(start, start + height);
  const size = Math.min(
    Math.floor(width / 3),
    Math.max(12, ...visible.map((e) => e.path?.length ?? 0)),
  );
  return visible.map((event, i) => {
    const [action, note] = label(detail, event);
    const prefix = `${selectionMarker(i + start === pos) + clock(event.at)}  `;
    const name = event.path
      ? `${pad(clip(clean(event.path), size), size)}  `
      : "";
    const description =
      width < 98
        ? action
        : `${pad(action, Math.max(11, action.length))} ${note ?? ""}`;
    const line = clip(prefix + name + description, width);
    if (i + start === pos) return paint(line, "focus");
    if (event.path && event.path === detail.selected)
      return paint(line, "accent");
    if (event.data.status === "failed") return paint(line, "failed");
    return line;
  });
}
