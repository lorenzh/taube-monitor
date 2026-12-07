import { clean, clip, paint, widthOf, wrapText } from "./terminal-chrome.ts";
import type { Transcript, Turn, TurnEvent } from "./turns.ts";

type Tool = Extract<TurnEvent, { type: "tool" }>;
export type Permission = Extract<TurnEvent, { type: "permission" }>;
export type TimelineItem = {
  key: string;
  start: number;
  end: number;
  message: boolean;
  expandable: boolean;
  // A permission block opens a read-only dialog instead of expanding.
  permission?: Permission;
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

function finishedToolSummary(calls: Tool[], terminal: boolean) {
  const counts = new Map<string, number>();
  for (const call of calls) {
    const state = toolState(call, terminal);
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  return ["✓", "✗", "–"]
    .filter((state) => counts.has(state))
    .map(
      (state) =>
        `${counts.get(state)} ${state === "–" ? "– interrupted" : state}`,
    )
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
  const label = `${request} · ${decision}`;
  return widthOf(label) <= width
    ? [label]
    : [clip(request, width), ...wrapText(decision, width)];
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
  },
) {
  const rows: string[] = [];
  // A group member's first prompt is the brief that every member received.
  let brief = session.group !== undefined;
  const items: TimelineItem[] = [];
  let ticking = false;
  function body(text: string, room: number) {
    const lines = renderBody(text, room);
    const last = lines.findLastIndex(
      (line) => Bun.stripANSI(line).trim() !== "",
    );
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
        widthOf(line) > width ? clip(Bun.stripANSI(line), width) : line,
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
  function prompt(
    key: string,
    at: string | undefined,
    text: string,
    status?: string,
    note?: string,
  ) {
    const wrapped = body(text, Math.max(1, width - 4));
    if (!wrapped.length) wrapped.push("");
    const long = wrapped.length > 3;
    const visible =
      long && !expanded.has(key) ? wrapped.slice(0, 3) : wrapped.slice();
    if (long && !expanded.has(key)) {
      const suffix = ` (+${wrapped.length - 3} lines)`;
      visible[2] =
        clip(Bun.stripANSI(visible[2]), width - 4 - widthOf(suffix)) + suffix;
    }
    const lines = visible.map(
      (line, i) => paint(clip(i ? "┃   " : "┃ › ", width), "prompt") + line,
    );
    if (status) lines.push(paint(clip(`┃   ${status}`, width), "label"));
    block(key, at, lines, true, long, note);
  }
  function toolBlock(
    key: string,
    calls: Tool[],
    terminal: boolean,
    finish?: string | null,
  ) {
    const running = calls.findLast((call) => toolState(call, terminal) === "…");
    const end = terminal ? Date.parse(finish ?? "") : now;
    const open = expanded.has(key);
    ticking ||= !!running;
    const info = running
      ? `running: ${clean(running.title)}`
      : finishedToolSummary(calls, terminal);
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

  function eventBlock(key: string, event: Exclude<TurnEvent, Tool>) {
    if (event.type === "text") {
      block(key, event.at, body(event.text, width));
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
  ) {
    for (let i = 0; i < list.length; i++) {
      const event = list[i];
      const key = `${base}/${i}`;
      if (event.type === "tool") {
        const calls = [event];
        while (list[i + 1]?.type === "tool") calls.push(list[++i] as Tool);
        toolBlock(key, calls, terminal, finish);
      } else {
        eventBlock(key, event);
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
  function turnBlock(runId: string, turn: Turn) {
    const base = JSON.stringify([runId, turn.messageId ?? turn.number]);
    const list = turn.events ?? [];
    const early = (event: TurnEvent) =>
      event.type === "selection" &&
      Date.parse(event.at) < Date.parse(turn.startedAt);
    events(`${base}/before`, list.filter(early), false);
    prompt(
      `${base}/prompt`,
      turn.startedAt,
      turn.prompt,
      undefined,
      brief ? "group brief" : undefined,
    );
    brief = false;
    if (turn.events)
      events(
        `${base}/events`,
        list.filter((e) => !early(e)),
        turn.status !== "running",
        turn.finishedAt,
      );
    else block(`${base}/answer`, turn.startedAt, body(turn.response, width));
    if (turn.omittedEvents)
      rows.push(clip(`${turn.omittedEvents} events omitted`, width));
    if (turn.status !== "running")
      endLine(turn.status, turn.startedAt, turn.finishedAt, turn.stopReason);
  }

  function deliveryBlock(msg: NonNullable<typeof view.messages>[number]) {
    if (msg.prompt !== undefined)
      prompt(
        JSON.stringify([
          msg.runId ?? view.sessionId,
          "delivery",
          msg.messageId,
        ]),
        msg.queuedAt,
        msg.prompt,
        msg.status,
      );
    else
      rows.push(
        "",
        clip(`Follow-up ${clean(msg.messageId)} · ${msg.status}`, width),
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
    if (msg.status !== "delivered") deliveryBlock(msg);
  }
  if (!rows.length) rows.push(clip("No turns yet.", width));
  return { rows, items, ticking };
}
