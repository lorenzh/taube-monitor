import { posix, win32 } from "node:path";
import { isKnownStatus, type Session, statuses } from "./events.ts";
import { formatJson, formatJsonFences } from "./json-presentation.ts";
import { createKeyboardHelp, keyLabel } from "./keyboard-help.ts";
import {
  type ColumnName,
  columnNames,
  type DashboardOptions,
  defaultBindings,
  type ShortcutAction,
} from "./monitor-config.ts";
import type { MonitorMouseEvent } from "./monitor-input.ts";
import {
  clean,
  clip,
  footerLine,
  graphemes,
  pad,
  paint,
  rule,
  sectionRule,
  selectionMarker,
  type Tone,
  terminalFrame,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";
import {
  createTimestampDisplay,
  localCalendarDay,
  type TimestampDisplay,
} from "./timestamp-display.ts";
import { groupConversations, type Transcript } from "./turns.ts";

export type MonitorSession = Session & {
  acpSessionId?: string;
  resumedFromSessionId?: string;
  conversationRunIds?: string[];
  requestId?: string;
  // Worktree root and cwd recorded when Taube was invoked.
  dispatcherProject?: string;
  dispatcherCwd?: string;
  dispatcher?: string;
  caller?:
    | { host: string; conversationId: string; source?: string }
    | { host?: undefined; conversationId?: undefined; source: "unknown" };
  cwd?: string;
  contextWindow?: { used: number; size: number };
  startedAt?: string;
  finishedAt?: string;
  exitCode?: number;
  model?: string;
  confirmedModel?: string;
  effort?: string;
};

const statusFilters = ["all", ...statuses] as const;
function tail(text: string, width: number) {
  const segments = graphemes.segment(text);
  let end = text.length;
  while (end > 0) {
    const last = segments.containing(end - 1);
    if (!last || widthOf(last.segment) > width) break;
    width -= widthOf(last.segment);
    end = last.index;
  }
  return text.slice(end);
}

// Preserve distinguishing suffixes on long dispatcher and session identifiers.
function clipMiddle(value: string, width: number) {
  if (widthOf(value) <= width) return value;
  const right = tail(value, Math.floor(width / 2));
  return clip(value, width - widthOf(right)) + right;
}

function filterLines(
  entries: [string, string][],
  width: number,
  feedback: string,
) {
  const lines: string[] = feedback
    ? [paint(clip(feedback, width), "title")]
    : [];
  for (const [label, raw] of entries) {
    const value = clean(raw);
    const chip = clip(
      `${label} ${clipMiddle(value, Math.max(1, Math.min(36, width - label.length - 1)))}`,
      width,
    );
    const styled = chip.startsWith(label)
      ? paint(label, "label") + chip.slice(label.length)
      : chip;
    const previous = lines.at(-1);
    if (previous && widthOf(previous) + 3 + widthOf(chip) <= width)
      lines[lines.length - 1] = `${previous}   ${styled}`;
    else lines.push(styled);
  }
  return lines;
}

function searchPrompt(query: string, width: number, shortcut: string) {
  const hint =
    width >= 52
      ? "   enter accept · esc cancel"
      : width >= 32
        ? "   ↵ save · esc"
        : "";
  const prefix =
    width >= 20
      ? shortcut === "/"
        ? "Search / "
        : "Search "
      : shortcut === "/"
        ? "/"
        : ">";
  const room = width - widthOf(prefix + hint) - 1;
  const text = clean(query);
  const value = widthOf(text) <= room ? text : `…${tail(text, room - 1)}`;
  return clip(`${prefix}${value}▏${hint}`, width);
}

function elapsed(session: MonitorSession, now: number) {
  const end =
    session.status === "running" ? now : Date.parse(session.finishedAt ?? "");
  const seconds = Math.floor(
    (end - Date.parse(session.startedAt ?? "")) / 1000,
  );
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function finishTime(session: MonitorSession) {
  const stamp = Date.parse(session.finishedAt ?? "");
  return Number.isFinite(stamp) ? stamp : -Infinity;
}

function isFinished(status: string) {
  return isKnownStatus(status) && status !== "running";
}

function sessionOrder(a: MonitorSession, b: MonitorSession) {
  const group = Number(isFinished(a.status)) - Number(isFinished(b.status));
  if (group) return group;
  if (isFinished(a.status)) {
    const newest = finishTime(b) - finishTime(a);
    if (newest) return newest;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function projectPath(session: MonitorSession) {
  return session.dispatcherProject ?? session.dispatcherCwd ?? "unknown";
}

function projectName(session: MonitorSession) {
  const path = clean(projectPath(session));
  if (!path) return "unknown";
  const paths = path.startsWith("/") ? posix : win32;
  return paths.basename(path) || paths.parse(path).root;
}

function callerName(session: MonitorSession) {
  const caller = session.caller;
  return caller?.host ? `${caller.host}:${caller.conversationId}` : "unknown";
}

type Column = {
  title: string;
  width: number;
  value: (session: MonitorSession) => string;
  fit?: (text: string, width: number) => string;
  name: ColumnName;
};

function clipPath(value: string, width: number) {
  return widthOf(value) <= width ? value : `…${tail(value, width - 1)}`;
}

const minimumWidths = {
  started: 7,
  finished: 8,
  duration: 8,
  session: 6,
  alias: 5,
  project: 7,
  dispatcher: 10,
  caller: 10,
  harness: 7,
  status: 4,
  model: 5,
  effort: 6,
  directory: 4,
} as const;
type ColumnSize = [ColumnName, number];

function defaultPriority(width: number): ColumnSize[] {
  const modelColumns: ColumnSize[] = [
    ["model", width >= 76 ? 12 : 9],
    ["effort", minimumWidths.effort],
  ];
  return [
    ["session", width >= 60 && width < 64 ? minimumWidths.session : 10],
    ["status", width >= 100 ? 13 : width >= 76 ? 11 : 4],
    ["harness", 7],
    ...(width >= 42 ? modelColumns : []),
    ["project", 7],
    ["alias", 13],
    ["duration", 8],
    ["started", width >= 88 ? 7 : 5],
    ["finished", width >= 88 ? 8 : 5],
    ["dispatcher", 10],
    ["directory", 9],
  ];
}

function columnSizes(
  width: number,
  names: readonly ColumnName[] | undefined,
  gap: number,
  timestamps: TimestampDisplay,
  showDates: boolean,
) {
  const priority = names
    ? names.map((name): ColumnSize => [name, minimumWidths[name]])
    : defaultPriority(width);
  let room = Math.max(1, width - 2);
  const sizes: ColumnSize[] = [];
  for (const [name, minimum] of priority) {
    const timeColumn = name === "started" || name === "finished";
    const preferred = timeColumn
      ? Math.max(minimum, timestamps.clockWidth)
      : minimum;
    const available = room - (sizes.length ? gap : 0);
    if (sizes.length && available < preferred) break;
    const cells = Math.min(available, preferred);
    sizes.push([name, cells]);
    room = available - cells;
  }
  if (!names)
    sizes.sort(([a], [b]) => columnNames.indexOf(a) - columnNames.indexOf(b));
  const status = sizes.find(([name]) => name === "status");
  if (status && status[1] === 4 && room >= 7) {
    const extra = room >= 9 && width >= 100 ? 9 : 7;
    status[1] += extra;
    room -= extra;
  }
  if (showDates) {
    const timeColumns = sizes.filter(
      ([name]) => name === "started" || name === "finished",
    );
    const dateRoom = timeColumns.length * timestamps.dateWidth;
    if (room >= dateRoom) {
      for (const column of timeColumns) column[1] += timestamps.dateWidth;
      room -= dateRoom;
    }
  }
  const weight = (name: ColumnName) =>
    name === "directory"
      ? 3
      : name === "session" ||
          name === "project" ||
          name === "alias" ||
          name === "model"
        ? 2
        : name === "dispatcher" || name === "harness" || name === "caller"
          ? 1
          : 0;
  let weights = sizes.reduce((sum, [name]) => sum + weight(name), 0);
  for (const entry of sizes) {
    const share = weight(entry[0]);
    if (!share) continue;
    const extra = Math.floor((room * share) / weights);
    entry[1] += extra;
    room -= extra;
    weights -= share;
  }
  return sizes;
}

const statusMarks = {
  running: "●",
  completed: "✓",
  failed: "!",
  interrupted: "–",
};

const shortStatus = {
  running: "RUN",
  completed: "DONE",
  failed: "FAIL",
  interrupted: "STOP",
};

function sessionColumns(
  width: number,
  now: number,
  names: readonly ColumnName[] | undefined,
  timestamps: TimestampDisplay,
  today: number,
  showDates: boolean,
) {
  const gap = width >= 100 ? 2 : 1;
  const sizes = columnSizes(width, names, gap, timestamps, showDates);
  return {
    focusColumn: sizes.find(([name]) => name === "session")?.[0] ?? sizes[0][0],
    columns: sizes.map(([name, cells]) =>
      sessionColumn(name, cells, now, timestamps, today),
    ),
    gap: " ".repeat(gap),
  };
}

function sessionColumn(
  name: ColumnName,
  cells: number,
  now: number,
  timestamps: TimestampDisplay,
  today: number,
): Column {
  const column = { width: cells, name };
  const time = (stamp?: string) => {
    const full = timestamps.display(stamp, today);
    return widthOf(full) <= cells ? full : timestamps.display(stamp);
  };
  switch (name) {
    case "started":
      return {
        ...column,
        title: cells >= 7 ? "Started" : "Start",
        value: (s) => time(s.startedAt),
      };
    case "finished":
      return {
        ...column,
        title: cells >= 8 ? "Finished" : "End",
        value: (s) => time(s.status === "running" ? undefined : s.finishedAt),
      };
    case "duration":
      return {
        ...column,
        title: cells >= 8 ? "Duration" : "Elapsed",
        value: (s) => elapsed(s, now),
      };
    case "session":
      return {
        ...column,
        title: cells >= 11 ? "ACP session" : cells >= 6 ? "ACP ID" : "ACP",
        value: (s) => clean(s.acpSessionId ?? "—"),
        fit: clipMiddle,
      };
    case "alias":
      return {
        ...column,
        title: "Alias",
        value: (s) => clean(s.requestId ?? "—"),
        fit: clipMiddle,
      };
    case "dispatcher":
      return {
        ...column,
        title: cells >= 10 ? "Dispatcher" : "Disp.",
        value: (s) => clean(s.dispatcher ?? "—"),
        fit: clipMiddle,
      };
    case "caller":
      return {
        ...column,
        title: "Caller",
        value: (s) => clean(callerName(s)),
        fit: clipMiddle,
      };
    case "project":
      return {
        ...column,
        title: "Project",
        value: projectName,
        fit: clipMiddle,
      };
    case "harness":
      return { ...column, title: "Harness", value: (s) => clean(s.target) };
    case "status":
      return {
        ...column,
        title: cells >= 6 ? "Status" : "Stat",
        value: (s) =>
          cells < 11 && isKnownStatus(s.status)
            ? shortStatus[s.status]
            : clean(s.status),
      };
    case "model":
      return {
        ...column,
        title: "Model",
        value: (s) => clean(s.model ?? "—"),
        fit: clipMiddle,
      };
    case "effort":
      return {
        ...column,
        title: "Effort",
        value: (s) => clean(s.effort ?? "—"),
      };
    case "directory":
      return {
        ...column,
        title: cells >= 10 ? "Target cwd" : "Cwd",
        value: (s) => clean(s.cwd ?? "") || "—",
        fit: clipPath,
      };
  }
}

function statusText(
  status: MonitorSession["status"],
  text: string,
  marked = false,
  focused = false,
) {
  const known = isKnownStatus(status) ? status : undefined;
  const value = marked && known ? `${statusMarks[known]} ${text}` : text;
  const tone = focused ? "focus" : known;
  return tone ? paint(value, tone) : value;
}

function sessionRow(
  layout: SessionLayout,
  session?: MonitorSession,
  selected = false,
) {
  const cells = layout.columns.map(
    ({ name, title, width, value, fit = clip }) => {
      if (!session)
        return pad(paint(clip(title.toUpperCase(), width), "label"), width);
      const text = fit(value(session), width);
      // When the user hides the session column, the first value still carries focus.
      const focused = selected && name === layout.focusColumn;
      if (name === "status")
        return pad(
          statusText(session.status, text, width >= 13, focused),
          width,
        );
      if (focused) return pad(paint(text, "focus"), width);
      if (name === "project" || name === "harness")
        return pad(paint(text, name), width);
      return pad(text, width);
    },
  );
  return paint(selectionMarker(selected), "title") + cells.join(layout.gap);
}

type SessionLayout = {
  width: number;
  columns: Column[];
  gap: string;
  focusColumn: ColumnName;
  headers: boolean;
  filtered: boolean;
  markSession: (row: number, session: MonitorSession) => void;
};

// Both sections get half the space under load. A short section lends its spare rows.
function activeHeight(
  height: number,
  running: number,
  finished: number,
  headers: boolean,
) {
  const demand = (count: number) => 1 + (count ? count + Number(headers) : 1);
  return Math.min(
    demand(running),
    Math.max(Math.ceil(height / 2), height - demand(finished)),
  );
}

// Each section owns its scroll offset. Keep the viewport still until focus crosses an edge.
function createSection(title: string, empty: string) {
  let first = 0;
  return function draw(
    sessions: MonitorSession[],
    focus: number,
    height: number,
    layout: SessionLayout,
    breakdown = "",
  ) {
    const { width, columns, headers, filtered, markSession } = layout;
    const heading = height >= 2;
    const columnHead = headers && sessions.length > 0;
    const slots = height - Number(heading) - Number(columnHead);
    first = Math.min(first, Math.max(0, sessions.length - slots));
    if (focus >= 0 && focus < sessions.length)
      first = Math.max(focus - slots + 1, Math.min(first, focus));

    const lines: string[] = [];
    if (heading) {
      const badge =
        sessions.length > slots
          ? `${first + 1}–${first + slots} of ${sessions.length}`
          : String(sessions.length);
      lines.push(sectionRule(title, badge, width, breakdown));
    }
    if (columnHead) lines.push(sessionRow(layout));
    if (!sessions.length)
      lines.push(clip(filtered ? "No matching sessions" : empty, width));
    for (let i = first; i < Math.min(sessions.length, first + slots); i++) {
      markSession(lines.length, sessions[i]);
      lines.push(
        width <= 2
          ? i === focus
            ? `›${clip(columns[0].value(sessions[i]), width - 1)}`
            : clip(columns[0].value(sessions[i]), width)
          : sessionRow(layout, sessions[i], i === focus),
      );
    }
    return lines;
  };
}

function wrapLine(line: string, width: number) {
  if (width < 2 || widthOf(line) <= width) return [clip(line, width)];
  return Bun.wrapAnsi(line, width, { hard: true })
    .split("\n")
    .map((part) => clip(part, width));
}

function cleanTranscript(value: string) {
  return Bun.stripANSI(value)
    .replace(/\r\n|[\r\u0085\u2028\u2029]/gu, "\n")
    .replaceAll("\t", "    ")
    .replace(/(?![\n\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}]/gu, "");
}

export function transcriptText(value: string, width: number) {
  return wrapText(cleanTranscript(value), width);
}

const markdownStyle =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Accept only Bun's display styles.
  /\x1b\[(?:[0-4]|9|2[2349]|[34][0-9]|[34]8;5;[0-9]{1,3})m/g;

function markdownColumns(text: string, width: number) {
  // Bun can wrap within a grapheme. Let the local wrapper handle those answers.
  if (!/\P{ASCII}/u.test(text)) return width;
  for (const { segment } of graphemes.segment(text)) {
    if (!/^.$/su.test(segment)) return 0;
  }
  return width;
}

function markdownLines(value: string, width: number, colors: boolean) {
  const text = cleanTranscript(value);
  let rendered: string;
  try {
    rendered = Bun.markdown.ansi(text, {
      columns: markdownColumns(text, width),
      colors,
      hyperlinks: false,
    });
  } catch {
    return transcriptText(text, width);
  }
  const visible = colors ? rendered.replace(markdownStyle, "") : rendered;
  // Bun folds soft line breaks and whitespace in prose. Keep the original
  // layout when the renderer only changed whitespace.
  if (
    visible.includes("\x1b") ||
    visible.replace(/\s/gu, "") === text.replace(/\s/gu, "")
  ) {
    return transcriptText(text, width);
  }
  return rendered
    .replace(/\n$/, "")
    .split("\n")
    .flatMap((row) => {
      // Entities can introduce controls even after the input was sanitized.
      const line = row
        .replaceAll("\t", "    ")
        .replace(/[\p{Zl}\p{Zp}]/gu, " ")
        // biome-ignore lint/suspicious/noControlCharactersInRegex: All remaining escapes passed the SGR check.
        .replace(/(?![\x1b\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}]/gu, "");
      const plain = line.replace(markdownStyle, "");
      if (widthOf(plain) > width) return transcriptText(plain, width);
      return line === plain ? [line] : [`${line}\x1b[0m`];
    });
}

type TranscriptMode = "Formatted" | "Plain";

function turnText(
  text: string,
  width: number,
  mode: TranscriptMode,
  colors: boolean,
) {
  if (mode === "Plain") return transcriptText(text, width);
  const json = formatJson(text);
  if (json !== undefined) return transcriptText(json, width);
  return markdownLines(formatJsonFences(text), width, colors);
}

// Rows the turns keep below a pinned session header.
const minimumTurnRows = 10;

// Row offsets within the transcript. The section offsets anchor a reader
// when an earlier turn grows or a follow-up changes delivery state.
type TurnRows = {
  number: number;
  header: number;
  headerEnd: number;
  prompt: number;
  answer: number;
  end: number;
};

function anchoredRow(top: number, previous: TurnRows, current: TurnRows) {
  // The blank separator belongs to the end of the preceding turn.
  if (top === previous.end) return current.end;
  if (top < previous.headerEnd)
    return Math.min(
      current.headerEnd - 1,
      current.header + top - previous.header,
    );
  const section =
    top >= previous.answer
      ? "answer"
      : top >= previous.prompt
        ? "prompt"
        : "header";
  return Math.min(
    current.end - 1,
    current[section] + (top - previous[section]),
  );
}

function transcriptLayout(
  view: Transcript | undefined,
  width: number,
  colors: boolean,
  mode: TranscriptMode,
  expanded: ReadonlySet<number>,
  timestamps: TimestampDisplay,
  today: number,
) {
  const turns: TurnRows[] = [];
  if (view?.kind !== "ready") {
    const messages = {
      loading: "Loading turns…",
      unavailable: "Turn history unavailable for this older session.",
      unsupported: "Installed Taube does not support sessions turns.",
      error: "Unable to read session turns.",
    };
    return { rows: wrapLine(messages[view?.kind ?? "loading"], width), turns };
  }
  const rows: string[] = [];
  if (view.incomplete)
    rows.push(...wrapLine("Some conversation history is unavailable.", width));
  for (const message of view.messages ?? []) {
    if (message.status !== "delivered") {
      rows.push(
        ...wrapLine(
          `Follow-up ${clean(message.messageId)} · ${message.status}`,
          width,
        ),
      );
    }
  }
  if (!view.turns.length) rows.push(...wrapLine("No turns yet.", width));

  const multi = view.turns.length > 1;
  // Reserve the focus column even for one turn so text does not shift when
  // a second turn arrives. The body aligns with the text after ▾.
  const prefix = width >= 16 ? "  " : "";
  const indent = `${prefix}${prefix}`;
  const room = width - indent.length;
  const answerTitle = clip("Answer", room, "");
  const answerRule = room - widthOf(answerTitle) - 1;
  const answerHeading =
    indent +
    paint(answerTitle, "answer") +
    (answerRule > 0 ? ` ${paint("━".repeat(answerRule), "edge")}` : "");
  const body = (text: string) =>
    turnText(text, room, mode, colors).map((line) =>
      line ? indent + line : "",
    );
  for (const turn of view.turns) {
    if (rows.length) rows.push("");
    const header = rows.length;
    const open = !multi || expanded.has(turn.number);
    const start = timestamps.display(turn.startedAt, today);
    const label = `${prefix}${open ? "▾" : "▸"} Message ${turn.number} · ${turn.status} · ${start}`;
    const previewRoom = width - widthOf(label) - 3;
    const preview =
      !open && previewRoom > 0
        ? clip(clean(turn.prompt).replace(/\s+/gu, " ").trim(), previewRoom)
        : "";
    const heading = preview ? `${label} · ${preview}` : label;
    const headerLines = wrapText(heading, width);
    const last = headerLines.length - 1;
    const ruleWidth = width - widthOf(headerLines[last]) - 1;
    if (open && ruleWidth > 0) headerLines[last] += ` ${"━".repeat(ruleWidth)}`;
    rows.push(...headerLines);
    const headerEnd = rows.length;
    let prompt = header;
    let answer = header;
    if (open) {
      prompt = rows.length;
      rows.push(...body(turn.prompt), "");
      answer = rows.length;
      rows.push(answerHeading, ...body(turn.response));
      const footer = [
        turn.finishedAt &&
          `Finished ${timestamps.display(turn.finishedAt, today, true)}`,
        turn.runId && `Taube run ${clean(turn.runId)}`,
        turn.messageId && `Message ID ${clean(turn.messageId)}`,
      ].filter((line): line is string => Boolean(line));
      if (footer.length) rows.push("");
      for (const line of footer)
        rows.push(...wrapLine(line, room).map((part) => indent + part));
    }
    turns.push({
      number: turn.number,
      header,
      headerEnd,
      prompt,
      answer,
      end: rows.length,
    });
  }
  return { rows, turns };
}

function contextSummary(
  context: MonitorSession["contextWindow"],
  width: number,
) {
  if (!context) return wrapText("Context  —", width);
  const fraction = context.used / context.size;
  const percent = `${Math.round(fraction * 100)}%`;
  const count = `${context.used.toLocaleString("en-US")} / ${context.size.toLocaleString("en-US")} tokens`;
  const tone =
    fraction >= 0.95 ? "failed" : fraction >= 0.8 ? "interrupted" : "accent";
  const label = "Context  ";
  const available = width - widthOf(label + percent + count) - 4;
  if (available < 8) {
    // Wrap before styling so even a split label fits a very narrow terminal.
    return wrapText(`${label}${percent}  ${count}`, width).map((line) =>
      line.replace(percent, (value) => paint(value, tone)),
    );
  }
  const cells = Math.min(20, available);
  const filled = Math.round(Math.min(1, fraction) * cells);
  const gauge =
    paint("━".repeat(filled), tone) + paint("┄".repeat(cells - filled), "edge");
  return [`${label}${paint(percent, tone)}  ${gauge}  ${count}`];
}

type DetailField = readonly [string, string | number | undefined, Tone?];

function directoryFields(session: MonitorSession): DetailField[] {
  const paths = [
    ["Project", session.dispatcherProject ?? session.dispatcherCwd],
    ["Invocation cwd", session.dispatcherCwd],
    ["Target cwd", session.cwd],
  ] as const;
  const directories: { labels: string[]; path: string | undefined }[] = [];
  for (const [label, path] of paths) {
    if (path === undefined && label === "Target cwd") continue;
    const same =
      path === undefined
        ? undefined
        : directories.find((directory) => directory.path === path);
    if (same) same.labels.push(label);
    else directories.push({ labels: [label], path });
  }
  return directories.map(({ labels, path }) => [
    labels.join(" + "),
    path ?? "unknown",
    labels.includes("Project") ? "project" : undefined,
  ]);
}

function detailMetadata(
  session: MonitorSession,
  width: number,
  now: number,
  timestamps: TimestampDisplay,
  today: number,
) {
  const harness = [
    ["Harness", session.target, "harness"],
    ["Model", session.model ?? "—"],
    ["Effort", session.effort ?? "—"],
    ["Confirmed", session.confirmedModel],
  ] as const;
  const status = [
    [
      "Status",
      session.status,
      isKnownStatus(session.status) ? session.status : undefined,
    ],
    ["Duration", elapsed(session, now)],
    [
      "Started",
      session.startedAt && timestamps.display(session.startedAt, today, true),
    ],
    [
      "Finished",
      session.finishedAt && timestamps.display(session.finishedAt, today, true),
    ],
    ["Exit code", session.exitCode],
  ] as const;
  const identity = [
    ["ACP session", session.acpSessionId ?? "—", "title"],
    ["Taube ID", session.id],
    ["Alias", session.requestId],
  ] as const;
  const caller = session.caller;
  const sharedDispatcher =
    caller?.host !== undefined &&
    caller.conversationId !== undefined &&
    session.dispatcher === `${caller.host}:${caller.conversationId}`;
  const origin = [
    ["Caller host", caller?.host ?? "unknown"],
    ["Caller ID", caller?.conversationId],
    ["Caller source", caller && (caller.source ?? "unknown")],
    [
      "Dispatcher",
      sharedDispatcher ? "Same as caller (host:ID)" : session.dispatcher,
    ],
  ] as const;
  const fields = (
    entries: readonly DetailField[],
    columns: number,
    labelWidth = columns >= 28 ? 11 : 0,
  ) =>
    entries.flatMap(([label, value, role]) => {
      if (value === undefined) return [];
      const prefix = `${label.padEnd(labelWidth)} `;
      const rows = wrapText(prefix + clean(String(value)), columns);
      // Wrap plain text first so controls never consume cells or split a grapheme.
      if (rows[0].startsWith(prefix)) {
        const style = (text: string) => (role ? paint(text, role) : text);
        rows[0] =
          paint(label, "label") +
          prefix.slice(label.length) +
          style(rows[0].slice(prefix.length));
        return [rows[0], ...rows.slice(1).map(style)];
      }
      return rows;
    });

  const gap = "   ";
  const leftWidth = Math.ceil((width - gap.length) / 2);
  const rightWidth = width - gap.length - leftWidth;
  const sideBySide = (left: string[], right: string[]) =>
    Array.from({ length: Math.max(left.length, right.length) }, (_, i) =>
      i < right.length
        ? pad(left[i] ?? "", leftWidth) + gap + right[i]
        : left[i],
    );
  const group = (
    title: string,
    entries: readonly DetailField[],
    columns: number,
    labelWidth?: number,
  ) => [
    ...wrapText(title, columns).map((line) => paint(line, "accent")),
    ...fields(entries, columns, labelWidth),
  ];
  // Give session and caller identifiers about 48 cells per group on wide terminals.
  const identification =
    width >= 96
      ? sideBySide(
          group("Session / run", identity, leftWidth),
          group("Caller / dispatcher", origin, rightWidth, 13),
        )
      : [
          ...group("Session / run", identity, width),
          ...group("Caller / dispatcher", origin, width, width >= 28 ? 13 : 0),
        ];
  // Put each group's fields on one row and wrap between whole fields.
  const inline = (entries: readonly DetailField[]) => {
    const rows: string[] = [];
    let line = "";
    let used = 0;
    for (const [label, value, role] of entries) {
      if (value === undefined) continue;
      const text = `${label} ${clean(String(value))}`;
      const cells = widthOf(text);
      if (cells > width) {
        if (line) rows.push(line);
        rows.push(...fields([[label, value, role]], width, 0));
        line = "";
        used = 0;
        continue;
      }
      const separator = line ? gap : "";
      if (line && used + separator.length + cells > width) {
        rows.push(line);
        line = "";
        used = 0;
      }
      const shown = role
        ? paint(clean(String(value)), role)
        : clean(String(value));
      line += `${line ? gap : ""}${paint(label, "label")} ${shown}`;
      used += (used ? gap.length : 0) + cells;
    }
    if (line) rows.push(line);
    return rows;
  };
  const metadata = [...inline(harness), ...inline(status)];
  return [
    ...contextSummary(session.contextWindow, width),
    ...identification,
    ...group(
      "Directories",
      directoryFields(session),
      width,
      width >= 32 ? 14 : 0,
    ),
    "",
    ...metadata,
    "",
  ];
}

function keyboardGuide({ bindings = defaultBindings }: DashboardOptions) {
  const primary = (action: ShortcutAction) =>
    keyLabel(bindings.byAction[action][0]);
  const movement = `${primary("moveUp")}/${primary("moveDown")}`;
  const helpHint = `${primary("help")} help`;
  const searchHint = `${primary("search")} search`;
  const detailsHint = `${primary("openDetails")} details`;
  const modeHint = `${primary("transcriptMode")} mode`;
  const quitHint = `${primary("quit")} quit`;
  const filterHints = [
    `${primary("statusFilter")} status`,
    `${primary("harnessFilter")} harness`,
    `${primary("dispatcherFilter")} dispatcher`,
    ...(primary("callerFilter") ? [`${primary("callerFilter")} caller`] : []),
  ];
  const clearHint = `${primary("clearFilters")} clear`;
  function footer(
    width: number,
    view: "overview" | "details",
    filtered: boolean,
    multi: boolean,
    canStop: boolean,
    sessions = false,
  ) {
    const back = `${primary("back")} back`;
    const navigation: string[] = [];
    const filters: string[] = [];
    const tools = width >= 32 ? [settingsLabel] : [];
    const separator = width >= 52 ? "  │  " : "  ";
    const left = () =>
      [navigation, filters]
        .filter((group) => group.length)
        .map((group) => group.join("  "))
        .join(separator);

    // Keep the utility keys together on the right. Only add a shortcut if it fits whole.
    function offer(group: string[], hint: string, first = false) {
      if (first) group.unshift(hint);
      else group.push(hint);
      const used = [left(), tools.join("  ")].filter(Boolean).join("  ");
      if (widthOf(used) > width) {
        if (first) group.shift();
        else group.pop();
      }
    }
    if (canStop) offer(tools, stopLabel, true);
    if (view === "overview") {
      offer(tools, helpHint, true);
      offer(navigation, detailsHint);
      offer(filters, searchHint);
      if (filtered) offer(filters, clearHint);
      offer(navigation, `${movement} move`, true);
    } else {
      navigation.push(
        clip(back, width - (tools.length ? widthOf(tools.join("  ")) + 2 : 0)),
      );
      if (multi) offer(navigation, `${primary("toggleDetails")} toggle`);
      if (sessions)
        offer(
          navigation,
          `${primary("previousSession")}/${primary("nextSession")} session`,
        );
      offer(navigation, `${movement} ${multi ? "turn" : "scroll"}`);
      offer(filters, modeHint);
      offer(filters, `${primary("pageUp")}/${primary("pageDown")} page`);
      offer(tools, helpHint, true);
    }
    offer(tools, quitHint, true);
    if (view === "overview")
      for (const hint of filterHints) offer(filters, hint);
    const right = tools.join("  ");
    const stopIndex = tools.indexOf(stopLabel);
    const hint = left() || (right ? "" : clip(helpHint, width));
    return {
      line: footerLine(pad(hint, width - widthOf(right)) + right, width),
      settingsColumn: tools.includes(settingsLabel)
        ? width - widthOf(settingsLabel) + 1
        : undefined,
      stopColumn:
        stopIndex < 0
          ? undefined
          : width - widthOf(tools.slice(stopIndex).join("  ")) + 1,
      backWidth: view === "overview" ? 0 : widthOf(navigation[0]),
    };
  }
  return { primary, footer };
}

const settingsLabel = "F2 settings";
const stopLabel = "F3 Stop";

export function createDashboard(options: DashboardOptions = {}) {
  let guide = keyboardGuide(options);
  let timestamps = createTimestampDisplay(options.dateTimeFormat);
  let settingsFooter: { row: number; column: number } | undefined;
  let stopFooter: typeof settingsFooter;

  function configure(next: DashboardOptions) {
    options = next;
    guide = keyboardGuide(next);
    timestamps = createTimestampDisplay(next.dateTimeFormat);
    cached = undefined;
  }
  let previousSnapshot: MonitorSession[] | undefined;
  let ordered: MonitorSession[] = [];
  let visible: MonitorSession[] = [];
  let dateColumns:
    | { sessions: MonitorSession[]; day: number; show: boolean }
    | undefined;
  let statusIndex = 0;
  let harness: string | undefined;
  let dispatcher: string | undefined;
  let caller: string | undefined;
  let query = "";
  let beforeSearch:
    | {
        query: string;
        selectedId?: string;
        index: number;
        details: boolean;
      }
    | undefined;
  let index = 0;
  let selectedId: string | undefined;
  let activeSessions: MonitorSession[] = [];
  let finishedSessions: MonitorSession[] = [];
  let finishedBreakdown = "";
  const drawActive = createSection("Active sessions", "No active sessions");
  const drawFinished = createSection(
    "Finished sessions",
    "No finished sessions",
  );
  let details = false;
  let mode: TranscriptMode = "Formatted";
  let help: ReturnType<typeof createKeyboardHelp> | undefined;
  let scroll = 0;
  let detailPageSize = 1;
  let activeRows = 0;
  const sessionRows = new Map<number, string>();
  let firstContentColumn = 1;
  let lastContentColumn = 0;
  let backRow = 0;
  // Terminal row and columns of the jump hint, when it shows.
  let jumpHit: { row: number; start: number; end: number } | undefined;
  let backWidth = 0;
  let detailSessionId: string | undefined;
  const expanded = new Set<number>();
  let turnCount = 0;
  let focusedTurn = 0;
  let metadataRows = 0;
  let turnRows: TurnRows[] = [];
  // Whether the last frame showed the final row, and from which offset.
  // Live text follows only while the reader has not scrolled since.
  let atEnd = true;
  let endScroll: number | undefined;
  // The snapshot drawn last. Only a new snapshot can bring new text.
  let shownView: Transcript | undefined;
  const headerHits = new Map<number, number>();
  let cached:
    | {
        view?: Transcript;
        width: number;
        colors: boolean;
        mode: TranscriptMode;
        today: number;
        layout: ReturnType<typeof transcriptLayout>;
      }
    | undefined;

  function inspectedSessionId() {
    return details && !beforeSearch ? selectedId : undefined;
  }

  function resetDetailSession(sessionId?: string) {
    detailSessionId = sessionId;
    scroll = 0;
    expanded.clear();
    focusedTurn = 0;
    turnCount = 0;
    turnRows = [];
    atEnd = true;
    endScroll = undefined;
    shownView = undefined;
    cached = undefined;
  }

  function inspectedLayout(
    sessionId: string,
    width: number,
    today: number,
    transcript?: Transcript,
  ) {
    if (detailSessionId !== sessionId) resetDetailSession(sessionId);
    const view = transcript?.sessionId === sessionId ? transcript : undefined;
    const colors = process.env.NO_COLOR === undefined;
    if (view?.kind === "ready" && view.turns.length !== turnCount) {
      const count = view.turns.length;
      if (turnCount === 0) {
        // On opening, show the running turn, or the latest one when all
        // turns have finished.
        const initial =
          view.turns.findLast((turn) => turn.status === "running")?.number ??
          count;
        expanded.add(initial);
        focusedTurn = initial;
      } else if (count > turnCount || count === 1) {
        // A new snapshot can introduce several turns at once. Open the newest
        // arrival and retain the state of every turn already on screen.
        expanded.add(count);
      }
      for (const number of expanded)
        if (number > count) expanded.delete(number);
      focusedTurn = Math.min(focusedTurn || count, count);
      turnCount = count;
    }
    if (
      cached?.width !== width ||
      cached.view !== view ||
      cached.mode !== mode ||
      cached.colors !== colors ||
      cached.today !== today
    ) {
      cached = {
        width,
        mode,
        colors,
        today,
        view,
        layout: transcriptLayout(
          view,
          width,
          colors,
          mode,
          expanded,
          timestamps,
          today,
        ),
      };
    }
    return cached.layout;
  }

  function revealTurn(number: number) {
    focusedTurn = number;
    const header = metadataRows + turnRows[number - 1].header;
    if (header < scroll || header >= scroll + detailPageSize) scroll = header;
  }

  function toggleTurn(number: number) {
    if (turnRows.length < 2) return;
    revealTurn(number);
    if (!expanded.delete(number)) expanded.add(number);
    cached = undefined;
  }

  function select(next: number) {
    index = Math.max(0, Math.min(next, visible.length - 1));
    selectedId = visible[index]?.id;
  }

  function refresh() {
    const needle = clean(query).normalize("NFC").toLowerCase();
    visible = ordered.filter(
      (s) =>
        (!statusIndex || s.status === statusFilters[statusIndex]) &&
        (harness === undefined || s.target === harness) &&
        (dispatcher === undefined || s.dispatcher === dispatcher) &&
        (caller === undefined || callerName(s) === caller) &&
        (!needle ||
          [
            s.id,
            ...(s.conversationRunIds ?? []),
            s.acpSessionId,
            s.requestId,
            s.dispatcher,
            s.target,
            callerName(s),
          ].some(
            (v) =>
              v !== undefined &&
              clean(v).normalize("NFC").toLowerCase().includes(needle),
          )),
    );
    const firstFinished = visible.findIndex((s) => isFinished(s.status));
    const split = firstFinished < 0 ? visible.length : firstFinished;
    activeSessions = visible.slice(0, split);
    finishedSessions = visible.slice(split);
    const totals = { completed: 0, failed: 0, interrupted: 0 };
    for (const { status } of finishedSessions) {
      if (isFinished(status)) totals[status]++;
    }
    finishedBreakdown = Object.entries(totals)
      .filter(([, count]) => count > 0)
      .map(([status, count]) => `${count} ${status}`)
      .join(" · ");
    const found = visible.findIndex(
      (s) =>
        s.id === selectedId ||
        (selectedId !== undefined &&
          s.conversationRunIds?.includes(selectedId)),
    );
    select(found < 0 ? index : found);
    if (!visible.length) {
      details = false;
      resetDetailSession();
    }
  }

  function cycle(
    value: (session: MonitorSession) => string | undefined,
    current?: string,
  ) {
    const values = [
      ...new Set(
        ordered.map(value).filter((v): v is string => v !== undefined),
      ),
    ].sort();
    if (current === undefined) return values[0];
    const position = values.indexOf(current);
    return position < 0 ? undefined : values[position + 1];
  }

  function key(key: string) {
    if (help) {
      if (help.key(key)) help = undefined;
      return;
    }
    if (beforeSearch) {
      if (key === "escape") {
        ({ query, selectedId, index, details } = beforeSearch);
        beforeSearch = undefined;
      } else if (key === "enter") {
        beforeSearch = undefined;
      } else if (key === "backspace") {
        query = query.slice(
          0,
          graphemes.segment(query).containing(query.length - 1)?.index ?? 0,
        );
      } else {
        const text = key.startsWith("text:")
          ? key.slice(5)
          : [...key].length === 1
            ? key
            : "";
        // Keep joiners in the edit buffer so Backspace erases a whole emoji.
        // Display and matching both pass through clean().
        query += Bun.stripANSI(text).replace(
          /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu,
          "",
        );
      }
      refresh();
      return;
    }
    if (key === "?") {
      help = createKeyboardHelp();
      return;
    }
    let step =
      key === "up" || key === "k" ? -1 : key === "down" || key === "j" ? 1 : 0;
    if (details && turnRows.length > 1 && (step || key === "tab")) {
      const next =
        key === "tab"
          ? (focusedTurn % turnRows.length) + 1
          : focusedTurn + step;
      revealTurn(Math.max(1, Math.min(next, turnRows.length)));
      return;
    }
    if (key === "pageup" || key === "pagedown") {
      const sectionRows =
        index < activeSessions.length
          ? activeRows
          : sessionRows.size - activeRows;
      const page = details ? detailPageSize : Math.max(1, sectionRows);
      step = key === "pageup" ? -page : page;
    }
    if (step) {
      if (details) scroll = Math.max(0, scroll + step);
      else select(index + step);
      return;
    }
    if (key === "home" || key === "end") {
      if (details) scroll = key === "home" ? 0 : Number.MAX_SAFE_INTEGER;
      else select(key === "home" ? 0 : visible.length - 1);
      return;
    }
    if (key === "previoussession" || key === "nextsession") {
      // Step through the filtered list, also while details stay open.
      select(index + (key === "nextsession" ? 1 : -1));
      return;
    }
    if (details) {
      if (key === "enter" || key === "p") {
        if (detailSessionId === selectedId) toggleTurn(focusedTurn);
        return;
      }
      if (key === "m") {
        mode = mode === "Formatted" ? "Plain" : "Formatted";
        return;
      }
    }
    if (key === "escape" || key === "left") {
      details = false;
    } else if (key === "/") {
      beforeSearch = { query, selectedId, index, details };
      details = false;
    } else if (key === "c") {
      statusIndex = 0;
      harness = undefined;
      dispatcher = undefined;
      caller = undefined;
      query = "";
      refresh();
    } else if (["f", "h", "d", "a"].includes(key)) {
      if (key === "f") statusIndex = (statusIndex + 1) % statusFilters.length;
      if (key === "h") harness = cycle((s) => s.target, harness);
      if (key === "d") dispatcher = cycle((s) => s.dispatcher, dispatcher);
      if (key === "a") caller = cycle(callerName, caller);
      refresh();
    } else if (
      (key === "right" || key === "enter") &&
      !details &&
      visible.length
    )
      details = true;
    else return;
    scroll = 0;
    if (!details && detailSessionId !== undefined) resetDetailSession();
  }

  function mouse(event: MonitorMouseEvent) {
    if (options.mouseEnabled === false) return;
    if (help) {
      if (help.mouse(event)) help = undefined;
      return;
    }
    if (beforeSearch) return;
    if (
      event.kind === "click" &&
      stopFooter &&
      event.y === stopFooter.row &&
      event.x >= stopFooter.column &&
      event.x < stopFooter.column + stopLabel.length
    )
      return "stop";
    if (
      event.kind === "click" &&
      settingsFooter &&
      event.y === settingsFooter.row &&
      event.x >= settingsFooter.column &&
      event.x < settingsFooter.column + settingsLabel.length
    )
      return "settings";
    if (event.kind !== "click") {
      const up = event.kind === "wheelUp";
      if (details) scroll = Math.max(0, scroll + (up ? -1 : 1));
      else key(up ? "up" : "down");
      return;
    }
    if (details) {
      const number = headerHits.get(event.y);
      if (
        number &&
        detailSessionId === selectedId &&
        event.x >= firstContentColumn &&
        event.x <= lastContentColumn
      )
        toggleTurn(number);
      else if (
        jumpHit &&
        event.y === jumpHit.row &&
        event.x >= jumpHit.start &&
        event.x <= jumpHit.end
      )
        scroll = Number.MAX_SAFE_INTEGER;
      else if (event.y === backRow && event.x >= 1 && event.x <= backWidth)
        key("left");
      return;
    }
    if (event.x < firstContentColumn || event.x > lastContentColumn) return;
    const id = sessionRows.get(event.y);
    if (!id) return;
    const next = visible.findIndex((session) => session.id === id);
    if (next >= 0) {
      select(next);
      key("right");
    }
  }

  function render(
    sessions: MonitorSession[],
    source: string,
    columns: number,
    rows: number,
    now: number,
    transcript?: Transcript,
    showHelp = true,
    stopControls?: {
      canStop: (run: MonitorSession | undefined) => boolean;
      message: (run: MonitorSession | undefined) => string | undefined;
    },
  ) {
    if (sessions !== previousSnapshot) {
      previousSnapshot = sessions;
      ordered = groupConversations(sessions).sort(sessionOrder);
      refresh();
    }
    const { primary } = guide;
    sessionRows.clear();
    headerHits.clear();
    activeRows = 0;
    settingsFooter = undefined;
    stopFooter = undefined;
    backRow = 0;
    jumpHit = undefined;
    const width = Math.floor(columns);
    const height = Math.floor(rows);
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width < 1 ||
      height < 1
    )
      return "";
    if (beforeSearch && height === 1)
      return paint(
        pad(searchPrompt(query, width, primary("search")), width),
        "title",
      );
    const { framed, inset, inside, row, bottom } = terminalFrame(width, height);
    const lines: string[] = [];
    const sourceLabel = clean(source);
    const sourceBelow =
      framed && widthOf(`╭─ TAUBE MONITOR ─ ${sourceLabel} ─╮`) > width;
    if (height >= 5)
      lines.push(rule("TAUBE MONITOR", sourceBelow ? "" : sourceLabel, width));
    if (sourceBelow) lines.push(row(clip(sourceLabel, inside)));
    const selected = visible[index];
    const inspecting = details && selected !== undefined;
    firstContentColumn = inset + 1;
    lastContentColumn = inset + inside;
    const entries: [string, string][] = [];
    if (statusIndex) entries.push(["Status", statusFilters[statusIndex]]);
    if (harness !== undefined) entries.push(["Harness", harness]);
    if (dispatcher !== undefined) entries.push(["Dispatcher", dispatcher]);
    if (caller !== undefined) entries.push(["Caller", clean(caller)]);
    if (query && !beforeSearch) entries.push(["Search", query]);
    if (inspecting && height >= 3)
      lines.push(
        width >= widthOf(`Session details · ${mode}`)
          ? rule("Session details", mode, width, framed)
          : clip(mode, width),
      );
    const footer = height >= 3 || (beforeSearch !== undefined && height >= 2);
    const bodyEnd = height - Number(footer) - Number(framed);
    const stopMessage = stopControls?.message(selected);
    const messageRows =
      stopMessage && width >= 2 && !beforeSearch
        ? wrapText(stopMessage, inside).slice(
            0,
            Math.max(0, bodyEnd - lines.length - 1),
          )
        : [];
    const contentEnd = bodyEnd - messageRows.length;
    const filtered = Boolean(entries.length || query || beforeSearch);
    const feedback =
      filtered && !inspecting
        ? `${visible.length}/${ordered.length} visible`
        : "";
    const room = contentEnd - lines.length;
    const filterRoom = room - (inspecting ? 1 : 4);
    if (filterRoom > 0)
      lines.push(
        ...filterLines(entries, inside, feedback).slice(0, filterRoom).map(row),
      );
    const remaining = contentEnd - lines.length;
    const spaced = !inspecting && height >= 14 && remaining >= 10;
    const topSpace = spaced && !sourceBelow;
    if (topSpace) lines.push(row(""));
    const capacity = remaining - Number(topSpace) - Number(spaced);
    const today = localCalendarDay(new Date(now));
    if (inspecting) {
      // While the end lies below, the bottom row shows a centered jump.
      const jumpKey = guide.primary("lastLine");
      // The key label may already show the arrow, as for ⇧↓.
      const arrow = jumpKey.includes("↓") ? "" : "↓ ";
      const jump = ` ${arrow}${jumpKey} latest `;
      const fits = widthOf(jump) <= inside;
      const layout = inspectedLayout(selected.id, inside, today, transcript);
      const metadata = detailMetadata(selected, inside, now, timestamps, today);
      // Keep the session header in place while turns scroll beneath it,
      // as long as enough rows remain for reading the turns.
      const pinned = capacity - metadata.length >= minimumTurnRows;
      const prefix = pinned ? 0 : metadata.length;
      const room = capacity - (pinned ? metadata.length : 0);
      const reserve = fits && room > 2;
      detailPageSize = Math.max(1, room - Number(reserve));
      // Follow live text while the reader sits at the end. A resize, toggle
      // or mode change keeps the reader's place instead.
      const fresh = transcript !== shownView;
      shownView = transcript;
      if (fresh && endScroll === scroll && turnRows.length > 0)
        scroll = Number.MAX_SAFE_INTEGER;
      else if (turnRows !== layout.turns || metadataRows !== prefix) {
        const top = scroll - metadataRows;
        const previous = turnRows.find(
          (turn) => turn.header <= top && top <= turn.end,
        );
        const current = previous && layout.turns[previous.number - 1];
        if (previous && current)
          scroll = prefix + anchoredRow(top, previous, current);
      }
      // Rows of the session header that scroll with the turns.
      metadataRows = prefix;
      turnRows = layout.turns;
      if (pinned) lines.push(...metadata.map(row));
      const content = pinned ? layout.rows : metadata.concat(layout.rows);
      scroll = Math.min(scroll, Math.max(0, content.length - room));
      atEnd = scroll + room >= content.length;
      endScroll = atEnd ? scroll : undefined;
      const shown = room - Number(reserve && !atEnd);
      const window = content.slice(scroll, scroll + shown);
      for (const turn of turnRows) {
        const offset = metadataRows + turn.header - scroll;
        const focused = turnRows.length > 1 && turn.number === focusedTurn;
        const end = Math.min(
          window.length,
          offset + turn.headerEnd - turn.header,
        );
        for (let line = Math.max(0, offset); line < end; line++) {
          if (turnRows.length > 1)
            headerHits.set(lines.length + line + 1, turn.number);
          const label = window[line];
          window[line] = paint(
            focused && line === offset
              ? clip(`›${label.slice(1)}`, inside)
              : label,
            focused ? "focus" : "title",
          );
        }
      }
      if (shown < room) {
        const margin = " ".repeat(Math.floor((inside - widthOf(jump)) / 2));
        // Color the key like the footer shortcuts so it reads as a key.
        window.push(`${margin} ${arrow}${paint(jumpKey, "shortcut")} latest`);
        const start = firstContentColumn + margin.length;
        jumpHit = {
          row: lines.length + window.length,
          start,
          end: start + widthOf(jump) - 1,
        };
      }
      lines.push(...window.map(row));
    } else {
      if (dateColumns?.sessions !== visible || dateColumns.day !== today) {
        const dated = (stamp?: string) => {
          const date = new Date(stamp ?? "");
          return (
            Number.isFinite(date.getTime()) && localCalendarDay(date) !== today
          );
        };
        dateColumns = {
          sessions: visible,
          day: today,
          show: visible.some(
            (session) =>
              dated(session.startedAt) ||
              (session.status !== "running" && dated(session.finishedAt)),
          ),
        };
      }
      const layout: SessionLayout = {
        markSession: (rowOffset, session) =>
          sessionRows.set(lines.length + rowOffset + 1, session.id),
        width: inside,
        ...sessionColumns(
          inside,
          now,
          options.columns,
          timestamps,
          today,
          dateColumns.show,
        ),
        headers: capacity >= 8 && inside >= 14,
        filtered: entries.length > 0 || Boolean(query),
      };
      const both = capacity >= 4;
      const top = both
        ? activeHeight(
            capacity,
            activeSessions.length,
            finishedSessions.length,
            layout.headers,
          )
        : !selected || !isFinished(selected.status)
          ? capacity
          : 0;
      if (top)
        lines.push(...drawActive(activeSessions, index, top, layout).map(row));
      activeRows = sessionRows.size;
      if (spaced) lines.push(row(""));
      if (top < capacity)
        lines.push(
          ...drawFinished(
            finishedSessions,
            index - activeSessions.length,
            capacity - top,
            layout,
            finishedBreakdown,
          ).map(row),
        );
    }
    while (lines.length < contentEnd) lines.push(row(""));
    lines.push(...messageRows.map((line) => row(paint(line, "title"))));
    if (framed) lines.push(bottom());
    if (beforeSearch)
      lines.push(paint(searchPrompt(query, width, primary("search")), "title"));
    else if (footer) {
      const bar = guide.footer(
        width,
        inspecting ? "details" : "overview",
        filtered,
        turnRows.length > 1,
        stopControls?.canStop(selected) ?? false,
        visible.length > 1,
      );
      if (bar.backWidth) backRow = lines.length + 1;
      backWidth = bar.backWidth;
      if (bar.settingsColumn !== undefined) {
        settingsFooter = { row: lines.length + 1, column: bar.settingsColumn };
      }
      if (bar.stopColumn !== undefined) {
        stopFooter = { row: lines.length + 1, column: bar.stopColumn };
      }
      lines.push(bar.line);
    }
    const background = lines.map((line) => pad(line, width)).join("\n");
    return showHelp && help
      ? help.render(background, width, height, options)
      : background;
  }
  return {
    render,
    configure,
    key,
    mouse,
    isSearching: () => beforeSearch !== undefined,
    isHelping: () => help !== undefined,
    selectedSessionId: () => selectedId,
    inspectedSessionId,
  };
}
