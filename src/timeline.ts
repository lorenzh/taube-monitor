import {
  interruptLines,
  interruptSign,
  redirectLinks,
} from "./interrupt-display.ts";
import type { WorkflowContext } from "./state/workflow-sessions.ts";
import {
  clean,
  clip,
  paint,
  stripAnsi,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";
import type { Transcript, Turn, TurnEvent } from "./turns.ts";

type Tool = Extract<TurnEvent, { type: "tool" }>;
function eventIdentity(event: TurnEvent) {
  if (event.type === "tool") return event.toolCallId;
  if (event.type === "permission") return event.requestId;
  return event.at;
}
export type Permission = Extract<TurnEvent, { type: "permission" }>;
export type TimelineItem = {
  key: string;
  start: number;
  // The first row after the item.
  end: number;
  message: boolean;
  expandable: boolean;
  // A permission block opens a read-only dialog instead of expanding.
  permission?: Permission;
  workflowPath?: string;
};

function duration(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const seconds = Math.floor(ms / 1000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

function toolState(tool: Tool, terminal: boolean) {
  if (!tool.finishedAt && terminal) return "–";
  if (tool.status === "completed") return "✓";
  if (tool.status === "failed") return "✗";
  return "…";
}

function toolDuration(tools: Tool[], end: number) {
  const intervals = tools
    .map((call) => [
      Date.parse(call.startedAt),
      call.finishedAt ? Date.parse(call.finishedAt) : end,
    ])
    .sort(([a], [b]) => a - b);
  let covered = -Infinity;
  let total = 0;
  for (const [start, finish] of intervals) {
    if (!Number.isFinite(finish)) continue;
    total += Math.max(0, finish - Math.max(start, covered));
    covered = Math.max(covered, finish);
  }
  return duration(total);
}

function finishedToolSummary(
  calls: Tool[],
  terminal: boolean,
  // Open calls of a turn that an interrupt cancelled are counted apart.
  redirected: boolean,
) {
  const counts = new Map<string, number>();
  for (const call of calls) {
    const state = toolState(call, terminal);
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  const open = redirected
    ? `${interruptSign()} cancelled by interrupt`
    : "– interrupted";
  return ["✓", "✗", "–"]
    .filter((state) => counts.has(state))
    .map((state) => `${counts.get(state)} ${state === "–" ? open : state}`)
    .join(" ");
}

export function permissionOutcome(
  event: Permission,
  time: (at?: string | null) => string,
) {
  const outcome =
    event.outcome === "selected"
      ? event.optionKind?.startsWith("allow")
        ? "allowed"
        : "rejected"
      : event.outcome === "expired"
        ? "denied (expired)"
        : event.outcome;
  const source =
    event.decidedBy && event.outcome !== "expired"
      ? ` (${event.decidedBy})`
      : "";
  const when =
    event.outcome === "pending" && event.expiresAt
      ? ` · expires ${time(event.expiresAt)}`
      : event.decidedAt
        ? ` · ${time(event.decidedAt)}`
        : "";
  return clean(outcome + source + when);
}

function permissionLines(
  width: number,
  event: Permission,
  time: (at?: string | null) => string,
) {
  const request = `⚑ Permission · ${clean(event.description)}`;
  const decision = permissionOutcome(event, time);
  const style = (text: string) =>
    event.decidedBy === "interrupt" ? paint(text, "redirected") : text;
  return widthOf(`${request} · ${decision}`) <= width
    ? [`${request} · ${style(decision)}`]
    : [clip(request, width), ...wrapText(decision, width).map(style)];
}

export function timelineLayout(
  view: Extract<Transcript, { kind: "ready" }>,
  width: number,
  expanded: ReadonlySet<string>,
  time: (stamp?: string | null) => string,
  renderBody: (text: string, width: number) => string[],
  now: number,
  session: {
    status: string;
    startedAt?: string;
    finishedAt?: string;
    group?: unknown;
    workflowContext?: WorkflowContext;
  },
) {
  const rows: string[] = [];
  // A group member's first prompt is the brief that every member received.
  let brief = session.group !== undefined;
  const items: TimelineItem[] = [];
  let ticking = false;
  function body(text: string, room: number) {
    const lines = renderBody(text, room);
    const last = lines.findLastIndex((line) => stripAnsi(line).trim() !== "");
    return lines.slice(0, last + 1);
  }
  function block(
    key: string,
    at: string | null | undefined,
    lines: string[],
    message = false,
    expandable = false,
    note?: string,
    permission?: Permission,
  ) {
    if (rows.length) rows.push("");
    const start = rows.length;
    rows.push(
      paint(clip(note ? `${time(at)} · ${note}` : time(at), width), "edge"),
      ...lines.map((line) =>
        widthOf(line) > width ? clip(stripAnsi(line), width) : line,
      ),
    );
    items.push({
      key,
      start,
      end: rows.length,
      message,
      expandable,
      ...(permission ? { permission } : {}),
    });
  }
  // Show three lines of a long text until the reader expands it.
  function preview(key: string, wrapped: string[], room: number) {
    const long = wrapped.length > 3;
    if (!long || expanded.has(key)) return { long, visible: wrapped };
    const visible = wrapped.slice(0, 3);
    const suffix = ` (+${wrapped.length - 3} lines)`;
    visible[2] = clip(stripAnsi(visible[2]), room - widthOf(suffix)) + suffix;
    return { long, visible };
  }
  function prompt(
    key: string,
    at: string | undefined,
    text: string,
    status?: string,
    note?: string,
  ) {
    const wrapped = body(text, Math.max(1, width - 4));
    if (!wrapped.length) wrapped.push("");
    const { long, visible } = preview(key, wrapped, width - 4);
    const lines = visible.map(
      (line, i) => paint(clip(i ? "┃   " : "┃ › ", width), "prompt") + line,
    );
    if (status) lines.push(paint(clip(`┃   ${status}`, width), "label"));
    block(key, at, lines, true, long, note);
  }
  // The partial output of a cancelled turn stays, and a long one collapses.
  function answerBlock(
    key: string,
    at: string,
    text: string,
    collapsible: boolean,
  ) {
    if (!collapsible) return block(key, at, body(text, width));
    const { long, visible } = preview(key, body(text, width), width);
    block(key, at, visible, false, long);
  }
  function toolBlock(
    key: string,
    calls: Tool[],
    terminal: boolean,
    finish?: string | null,
    redirected = false,
  ) {
    const running = calls.findLast((call) => toolState(call, terminal) === "…");
    const end = terminal ? Date.parse(finish ?? "") : now;
    const open = expanded.has(key);
    ticking ||= !!running;
    const info = running
      ? `running: ${clean(running.title)}`
      : finishedToolSummary(calls, terminal, redirected);
    const elapsed = running
      ? duration(now - Date.parse(calls[0].startedAt))
      : toolDuration(calls, end);
    const tail = ` · ${elapsed}`;
    const heading = `${open ? "▾" : "▸"} ${calls.length} tool call${calls.length === 1 ? "" : "s"} · ${info}`;
    const lines = [
      clip(clip(heading, width - widthOf(tail)) + tail, width),
      ...(open ? calls.map((call) => toolLine(call, terminal, end)) : []),
    ];
    block(key, calls[0].startedAt, lines, false, true);
  }

  function toolLine(call: Tool, terminal: boolean, end: number) {
    const suffix = `  ${toolDuration([call], end)}  ${time(call.startedAt)}`;
    const label = `    ${toolState(call, terminal)} ${clean(call.kind)}  ${clean(call.title)}`;
    return clip(clip(label, width - widthOf(suffix)) + suffix, width);
  }

  function eventBlock(
    key: string,
    event: Exclude<TurnEvent, Tool>,
    redirected: boolean,
  ) {
    if (event.type === "text") {
      answerBlock(key, event.at, event.text, redirected);
    } else if (event.type === "selection") {
      const lines = [];
      for (const [name, change] of [
        ["Model", event.model],
        ["Effort", event.effort],
      ] as const)
        if (change)
          lines.push(
            clip(
              `◆ ${name} ${clean(change.from ?? "—")} → ${clean(change.to ?? "—")}`,
              width,
            ),
          );
      block(key, event.at, lines);
    } else if (event.type === "permission") {
      block(
        key,
        event.at,
        permissionLines(width, event, time),
        false,
        true,
        undefined,
        event,
      );
    }
  }

  function events(
    base: string,
    list: TurnEvent[],
    terminal: boolean,
    finish?: string | null,
    redirected = false,
  ) {
    const occurrences = new Map<string, number>();
    for (let i = 0; i < list.length; i++) {
      const event = list[i];
      const eventKey = JSON.stringify([event.type, eventIdentity(event)]);
      const occurrence = occurrences.get(eventKey) ?? 0;
      occurrences.set(eventKey, occurrence + 1);
      const key = `${base}/${eventKey}/${occurrence}`;
      if (event.type === "tool") {
        const calls = [event];
        while (list[i + 1]?.type === "tool") calls.push(list[++i] as Tool);
        toolBlock(key, calls, terminal, finish, redirected);
      } else {
        eventBlock(key, event, redirected);
      }
    }
  }

  function endLine(
    status: string,
    start?: string,
    finish?: string | null,
    reason?: string | null,
  ) {
    const mark = status === "completed" ? "✓" : status === "failed" ? "✗" : "–";
    rows.push(
      "",
      clip(
        [
          `${mark} ${clean(status)}`,
          status === "failed" && reason && clean(reason),
          finish && duration(Date.parse(finish) - Date.parse(start ?? "")),
        ]
          .filter(Boolean)
          .join(" · "),
        width,
      ),
      paint("─".repeat(width), "edge"),
    );
  }
  const links = redirectLinks(view.turns);
  // Replacement messages that are shown beside their forced-stopped turn.
  const placed = new Set<string>();

  function promptNote(turn: Turn) {
    if (brief) return "group brief";
    const from = links.from.get(turn.number);
    if (from !== undefined) return `${interruptSign()} redirects turn ${from}`;
  }

  function turnOutput(base: string, turn: Turn, list: TurnEvent[]) {
    const redirected = turn.interruptedBy !== undefined;
    if (turn.events)
      events(
        `${base}/events`,
        list,
        turn.status !== "running",
        turn.finishedAt,
        redirected,
      );
    // A cancelled turn without output leaves no empty block behind.
    else if (!redirected || turn.response)
      answerBlock(`${base}/answer`, turn.startedAt, turn.response, redirected);
  }

  // A turn that an interrupt cancelled gets its own end: the actor, the time
  // and either the next turn or the discarded replacement.
  function interruptEnd(turn: Turn, by: NonNullable<Turn["interruptedBy"]>) {
    const elapsed =
      turn.finishedAt &&
      duration(Date.parse(turn.finishedAt) - Date.parse(turn.startedAt));
    rows.push(
      "",
      ...interruptLines(turn.number, by, {
        elapsed,
        at: time(by.at),
        next: links.to.get(turn.number),
      })
        .flatMap((line) => wrapText(line, width))
        .map((line) => paint(line.trimStart(), "redirected")),
    );
    const replacement =
      by.outcome === "forced_stop" &&
      view.messages?.find((msg) => msg.messageId === by.messageId);
    if (replacement && replacement.status === "discarded") {
      placed.add(replacement.messageId);
      deliveryBlock(replacement, `replaces turn ${turn.number}`);
    }
    rows.push(paint("─".repeat(width), "edge"));
  }

  function turnEnd(turn: Turn) {
    if (turn.status === "running") return;
    if (turn.interruptedBy) interruptEnd(turn, turn.interruptedBy);
    else endLine(turn.status, turn.startedAt, turn.finishedAt, turn.stopReason);
  }

  function turnBlock(runId: string, turn: Turn) {
    const base = JSON.stringify([
      runId,
      turn.messageId ?? turn.sourceTurnNumber ?? turn.number,
    ]);
    const list = turn.events ?? [];
    const early = (event: TurnEvent) =>
      event.type === "selection" &&
      Date.parse(event.at) < Date.parse(turn.startedAt);
    events(`${base}/before`, list.filter(early), false);
    const workflow =
      session.workflowContext?.prompts.get(runId)?.[
        (turn.sourceTurnNumber ?? turn.number) - 1
      ];
    prompt(
      `${base}/prompt`,
      turn.startedAt,
      turn.prompt,
      undefined,
      workflow
        ? clean(workflow.path) +
            (workflow.correction ? " · schema correction" : "")
        : promptNote(turn),
    );
    if (workflow) items[items.length - 1].workflowPath = workflow.path;
    brief = false;
    turnOutput(
      base,
      turn,
      list.filter((e) => !early(e)),
    );
    if (turn.omittedEvents)
      rows.push(clip(`${turn.omittedEvents} events omitted`, width));
    turnEnd(turn);
  }

  function deliveryBlock(
    msg: NonNullable<typeof view.messages>[number],
    note?: string,
  ) {
    const status = msg.reason
      ? `${msg.status} · reason: ${clean(msg.reason)}`
      : msg.status;
    if (msg.prompt !== undefined)
      prompt(
        JSON.stringify([
          msg.runId ?? view.sessionId,
          "delivery",
          msg.messageId,
        ]),
        msg.queuedAt,
        msg.prompt,
        status,
        note,
      );
    else
      rows.push(
        "",
        clip(`Follow-up ${clean(msg.messageId)} · ${status}`, width),
      );
  }

  if (view.incomplete)
    rows.push(clip("Some conversation history is unavailable.", width));
  for (const run of view.runs ?? [
    { ...session, id: view.sessionId, runEvents: view.runEvents },
  ]) {
    const runTurns = view.turns.filter(
      (t) => (t.runId ?? view.sessionId) === run.id,
    );
    events(
      `${run.id}/setup`,
      run.runEvents ?? [],
      run.status !== "running",
      run.finishedAt,
    );
    if (!runTurns.length && run.status !== "running")
      endLine(run.status, run.startedAt, run.finishedAt);
    for (const turn of runTurns) turnBlock(run.id, turn);
  }
  for (const msg of view.messages ?? []) {
    if (msg.status !== "delivered" && !placed.has(msg.messageId))
      deliveryBlock(msg);
  }
  if (!rows.length) rows.push(clip("No turns yet.", width));
  return { rows, items, ticking };
}
