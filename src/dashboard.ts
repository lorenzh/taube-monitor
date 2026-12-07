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
import { type TimelineItem, timelineLayout } from "./timeline.ts";
import {
  createTimestampDisplay,
  localCalendarDay,
  type TimestampDisplay,
} from "./timestamp-display.ts";
import { groupConversations, type Transcript } from "./turns.ts";

export type WorktreeChanges = {
  exists: boolean;
  merged: boolean | null;
  commits: number | null;
  files: number | null;
  added: number | null;
  removed: number | null;
  uncommitted: number | null;
};

type Worktree = {
  path: string;
  branch: string;
  base: string;
  baseRef: string | null;
  dirtyAtStart: boolean;
  rootSessionId: string;
  changesSeq: number;
  changes: WorktreeChanges | null;
  changesError?: string;
};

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
  worktree?: Worktree;
  sessionMode?: { requested: string | null; applied: string | null };
  contextWindow?: { used: number; size: number };
  startedAt?: string;
  queuedAt?: string;
  runStartedAt?: string;
  timing?: { slotWaitMs?: number };
  queue?: { position: number };
  finishedAt?: string;
  exitCode?: number;
  model?: string;
  confirmedModel?: string;
  confirmedAt?: string;
  effort?: string;
};

const statusFilters = ["all", ...statuses, "queued", "worktree"] as const;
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

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function runStart(session: MonitorSession) {
  if (session.status === "queued") return;
  return session.runStartedAt ?? session.startedAt;
}

function elapsed(session: MonitorSession, now: number) {
  if (session.status === "queued")
    return duration(now - Date.parse(session.queuedAt ?? ""));
  const end =
    session.status === "running" ? now : Date.parse(session.finishedAt ?? "");
  return duration(end - Date.parse(runStart(session) ?? ""));
}

function finishTime(session: MonitorSession) {
  const stamp = Date.parse(session.finishedAt ?? "");
  return Number.isFinite(stamp) ? stamp : -Infinity;
}

function isFinished(status: string) {
  return (
    status === "completed" || status === "failed" || status === "interrupted"
  );
}

function queuedTime(session: MonitorSession) {
  const stamp = Date.parse(session.queuedAt ?? "");
  return Number.isFinite(stamp) ? stamp : Infinity;
}

function sessionOrder(a: MonitorSession, b: MonitorSession) {
  const group = Number(isFinished(a.status)) - Number(isFinished(b.status));
  if (group) return group;
  const queue = Number(a.status === "queued") - Number(b.status === "queued");
  if (queue) return queue;
  if (a.status === "queued") {
    const oldest = queuedTime(a) - queuedTime(b);
    if (oldest) return oldest;
  }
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

function asciiLocale() {
  const locale = process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG;
  return locale === "C" || locale === "POSIX";
}

function worktreeMark() {
  return asciiLocale() ? "wt:" : "⑂";
}

function worktreeName(path: string) {
  return clean((path.startsWith("/") ? posix : win32).basename(path));
}

export function worktreeLabel(session: MonitorSession) {
  if (session.worktree)
    return `${worktreeMark()} ${worktreeName(session.worktree.path)}`;
}

function matchesSearch(session: MonitorSession, needle: string) {
  if (!needle) return true;
  const tree = session.worktree;
  return [
    session.id,
    ...(session.conversationRunIds ?? []),
    session.acpSessionId,
    session.requestId,
    session.dispatcher,
    session.target,
    callerName(session),
    tree?.branch,
    tree && worktreeName(tree.path),
  ].some((value) =>
    clean(value ?? "")
      .normalize("NFC")
      .toLowerCase()
      .includes(needle),
  );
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

function defaultPriority(width: number, hasWorktrees: boolean): ColumnSize[] {
  const effort: ColumnSize = ["effort", minimumWidths.effort];
  const project: ColumnSize = ["project", 7];
  const dispatcher: ColumnSize = ["dispatcher", 10];
  const finished: ColumnSize = ["finished", width >= 88 ? 8 : 5];
  const priority: ColumnSize[] = [
    ["session", width >= 60 && width < 64 ? minimumWidths.session : 10],
    ["status", width >= 100 ? 13 : width >= 76 ? 11 : 4],
    ["harness", 7],
  ];
  if (width >= 42) priority.push(["model", width >= 76 ? 12 : 9]);
  if (!hasWorktrees) {
    if (width >= 42) priority.push(effort);
    priority.push(project);
  }
  priority.push(
    ["alias", 13],
    ["duration", 8],
    ["started", width >= 88 ? 7 : 5],
  );
  // Give the worktree label space before optional metadata at mockup widths.
  if (hasWorktrees)
    priority.push(["directory", 14], dispatcher, finished, project, effort);
  else priority.push(finished, dispatcher, ["directory", 9]);
  return priority;
}

function reserveColumnSpace(
  sizes: ColumnSize[],
  room: number,
  width: number,
  timestamps: TimestampDisplay,
  showDates: boolean,
) {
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
  return room;
}

const columnWeights: Partial<Record<ColumnName, number>> = {
  directory: 3,
  session: 2,
  project: 2,
  alias: 2,
  model: 2,
  dispatcher: 1,
  harness: 1,
  caller: 1,
};

function distributeColumnSpace(sizes: ColumnSize[], room: number) {
  let weights = sizes.reduce(
    (sum, [name]) => sum + (columnWeights[name] ?? 0),
    0,
  );
  for (const entry of sizes) {
    const share = columnWeights[entry[0]];
    if (!share) continue;
    const extra = Math.floor((room * share) / weights);
    entry[1] += extra;
    room -= extra;
    weights -= share;
  }
}

function columnSizes(
  width: number,
  names: readonly ColumnName[] | undefined,
  gap: number,
  timestamps: TimestampDisplay,
  showDates: boolean,
  hasWorktrees: boolean,
) {
  const priority = names
    ? names.map((name): ColumnSize => [name, minimumWidths[name]])
    : defaultPriority(width, hasWorktrees);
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
  room = reserveColumnSpace(sizes, room, width, timestamps, showDates);
  distributeColumnSpace(sizes, room);
  return sizes;
}

export const queuedMark = "◌";
const waiting = "WAIT";

export function queuedCell(session: MonitorSession, width = Infinity) {
  if (width < 6) return waiting;
  const mark = asciiLocale() ? "o" : queuedMark;
  const label = `${mark} ${waiting}`;
  const position = session.queue?.position;
  if (position === undefined) return label;
  const withPosition = `${label} #${position}`;
  return widthOf(withPosition) <= width ? withPosition : label;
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
  hasWorktrees: boolean,
) {
  const gap = width >= 100 ? 2 : 1;
  const sizes = columnSizes(
    width,
    names,
    gap,
    timestamps,
    showDates,
    hasWorktrees,
  );
  return {
    focusColumn: sizes.find(([name]) => name === "session")?.[0] ?? sizes[0][0],
    columns: sizes.map(([name, cells]) =>
      sessionColumn(name, cells, now, timestamps, today),
    ),
    gap: " ".repeat(gap),
  };
}

function sessionTitle(cells: number) {
  if (cells >= 11) return "ACP session";
  return cells >= 6 ? "ACP ID" : "ACP";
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
        value: (s) => (s.status === "queued" ? "" : time(runStart(s))),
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
        title: sessionTitle(cells),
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
        value: (s) => statusLabel(s, cells),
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
        value: (s) => {
          const label = worktreeLabel(s);
          return label === undefined
            ? clipPath(clean(s.cwd ?? "") || "—", cells)
            : clip(label, cells);
        },
      };
  }
}

function statusLabel(session: MonitorSession, width: number) {
  const { status } = session;
  if (status === "queued") return queuedCell(session, width);
  return width < 11 && isKnownStatus(status)
    ? shortStatus[status]
    : clean(status);
}

function statusTone(status: string) {
  if (status === "queued" || isKnownStatus(status)) return status;
}

function statusText(
  status: MonitorSession["status"],
  text: string,
  marked = false,
  focused = false,
) {
  const known = statusTone(status);
  const value =
    marked && known && known !== "queued"
      ? `${statusMarks[known]} ${text}`
      : text;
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

function sectionSessionRow(
  layout: SessionLayout,
  session: MonitorSession,
  selected: boolean,
) {
  const { columns, width } = layout;
  if (width > 2) return sessionRow(layout, session, selected);
  const value = columns[0].value(session);
  return selected ? `›${clip(value, width - 1)}` : clip(value, width);
}

function sectionCount(first: number, slots: number, count: number) {
  return count > slots
    ? `${first + 1}–${first + slots} of ${count}`
    : String(count);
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
    const { width, headers, filtered, markSession } = layout;
    const heading = height >= 2;
    const columnHead = headers && sessions.length > 0;
    const slots = height - Number(heading) - Number(columnHead);
    first = Math.min(first, Math.max(0, sessions.length - slots));
    if (focus >= 0 && focus < sessions.length)
      first = Math.max(focus - slots + 1, Math.min(first, focus));

    const lines: string[] = [];
    if (heading) {
      const badge = sectionCount(first, slots, sessions.length);
      lines.push(sectionRule(title, badge, width, breakdown));
    }
    if (columnHead) lines.push(sessionRow(layout));
    if (!sessions.length)
      lines.push(clip(filtered ? "No matching sessions" : empty, width));
    for (let i = first; i < Math.min(sessions.length, first + slots); i++) {
      markSession(lines.length, sessions[i]);
      lines.push(sectionSessionRow(layout, sessions[i], i === focus));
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

function transcriptLayout(
  view: Transcript | undefined,
  width: number,
  colors: boolean,
  mode: TranscriptMode,
  expanded: ReadonlySet<string>,
  timestamps: TimestampDisplay,
  today: number,
  now: number,
  session: MonitorSession,
) {
  if (view?.kind === "ready")
    return timelineLayout(
      view,
      width,
      expanded,
      (stamp) => {
        const dated = timestamps.display(stamp, today, true);
        return widthOf(dated) <= width
          ? dated
          : timestamps.display(stamp, undefined, true);
      },
      (text, room) => turnText(text, room, mode, colors),
      now,
      session,
    );
  const messages = {
    loading: "Loading turns…",
    unavailable: "Turn history unavailable for this older session.",
    unsupported: "Installed Taube does not support sessions turns.",
    incompatible:
      "Incompatible Taube CLI. Reading this journal requires Taube 0.5.0 or later.",
    error: "Unable to read session turns.",
  };
  return {
    rows: wrapLine(messages[view?.kind ?? "loading"], width),
    items: [] as TimelineItem[],
    ticking: false,
  };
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

export function changesText(changes: WorktreeChanges | null) {
  if (!changes) return "—";
  const { files, added, removed, commits, uncommitted } = changes;
  const count = (value: number | null, sign = "") =>
    value === null ? "—" : sign + value;
  const pending =
    uncommitted === 0 ? "clean" : `${count(uncommitted)} uncommitted`;
  return `${count(files)} files ${count(added, "+")} ${count(removed, "−")} · ${count(commits)} ${commits === 1 ? "commit" : "commits"} · ${pending}`;
}

export function worktreeRows(session: MonitorSession): DetailField[] {
  const tree = session.worktree;
  if (!tree) return [];
  const baseRef = tree.baseRef === null ? "" : ` (${tree.baseRef})`;
  const removed = tree.changes?.exists === false ? " · removed" : "";
  const unmerged =
    isFinished(session.status) && tree.changes?.merged === false
      ? " · not merged"
      : "";
  const branch = `${worktreeMark()} ${tree.branch} from ${tree.base.slice(0, 7)}${baseRef}${unmerged}${removed}`;
  const rows: DetailField[] = [
    ["Branch", branch],
    ["Changes", changesText(tree.changes)],
  ];
  if (tree.changesError) rows.push(["", tree.changesError, "edge"]);
  if (tree.dirtyAtStart) rows.push(["", "Started with uncommitted changes"]);
  return rows;
}

function directoryFields(session: MonitorSession): DetailField[] {
  const paths = [
    ["Project", session.dispatcherProject ?? session.dispatcherCwd],
    ["Invocation cwd", session.dispatcherCwd],
    ["Target cwd", session.worktree?.path ?? session.cwd],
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

const detailGap = "   ";

function detailFields(
  entries: readonly DetailField[],
  columns: number,
  labelWidth = columns >= 28 ? 11 : 0,
) {
  return entries.flatMap(([label, value, role]) => {
    if (value === undefined) return [];
    const prefix = label ? `${label.padEnd(labelWidth)} ` : "";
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
}

function detailGroup(
  title: string,
  entries: readonly DetailField[],
  columns: number,
  labelWidth?: number,
) {
  return [
    ...wrapText(title, columns).map((line) => paint(line, "accent")),
    ...detailFields(entries, columns, labelWidth),
  ];
}

// Keep fields together when they fit and wrap long values on their own rows.
function inlineDetailFields(entries: readonly DetailField[], width: number) {
  const rows: string[] = [];
  let line = "";
  let used = 0;
  function flush() {
    if (line) rows.push(line);
    line = "";
    used = 0;
  }
  for (const [label, value, role] of entries) {
    if (value === undefined) continue;
    const cleanValue = clean(String(value));
    const cells = widthOf(`${label} ${cleanValue}`);
    if (cells > width) {
      flush();
      rows.push(...detailFields([[label, value, role]], width, 0));
      continue;
    }
    const separator = line ? detailGap : "";
    if (used + separator.length + cells > width) flush();
    const shown = role ? paint(cleanValue, role) : cleanValue;
    line += `${line ? detailGap : ""}${paint(label, "label")} ${shown}`;
    used += (used ? detailGap.length : 0) + cells;
  }
  flush();
  return rows;
}

function queueDetailFields(
  session: MonitorSession,
  now: number,
  time: (stamp?: string) => string | undefined,
) {
  const queued = time(session.queuedAt);
  if (session.status === "queued")
    return [
      ["Queued", queued],
      ["Waiting", elapsed(session, now)],
      ["Queue position", session.queue?.position],
    ] as const;
  const sinceQueued =
    session.runStartedAt && session.queuedAt
      ? Date.parse(session.runStartedAt) - Date.parse(session.queuedAt)
      : undefined;
  const waited =
    queued || session.timing?.slotWaitMs
      ? (session.timing?.slotWaitMs ?? sinceQueued)
      : undefined;
  return [
    ["Queued", queued],
    ["Waited", waited === undefined ? undefined : duration(waited)],
  ] as const;
}

function detailRunFields(
  session: MonitorSession,
  width: number,
  now: number,
  timestamps: TimestampDisplay,
  today: number,
) {
  const since = session.confirmedAt
    ? ` (since ${timestamps.display(session.confirmedAt, today)})`
    : "";
  const harness = [
    ["Harness", session.target, "harness"],
    ["Model", (session.model ?? "—") + (session.effort ? "" : since)],
    ["Effort", session.effort ? session.effort + since : "—"],
    ["Confirmed", session.confirmedModel],
  ] as const;
  const time = (stamp?: string) =>
    stamp && timestamps.display(stamp, today, true);
  const status = [
    ["Status", session.status, statusTone(session.status)],
    [
      "Duration",
      session.status === "queued" ? undefined : elapsed(session, now),
    ],
    ...queueDetailFields(session, now, time),
    ["Started", time(runStart(session))],
    ["Finished", time(session.finishedAt)],
    ["Exit code", session.exitCode],
  ] as const;
  return [
    ...inlineDetailFields(harness, width),
    ...sessionModeRows(session, width),
    ...inlineDetailFields(status, width),
  ];
}

function sessionModeRows(session: MonitorSession, width: number) {
  if (!session.sessionMode) return [];
  const { requested, applied } = session.sessionMode;
  return detailFields(
    [
      [
        "Session mode",
        `Requested ${requested ?? "—"} · Applied ${applied ?? "—"}`,
      ],
    ],
    width,
  );
}

function detailMetadata(
  session: MonitorSession,
  width: number,
  now: number,
  timestamps: TimestampDisplay,
  today: number,
) {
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
  const gap = detailGap;
  const leftWidth = Math.ceil((width - gap.length) / 2);
  const rightWidth = width - gap.length - leftWidth;
  const sideBySide = (left: string[], right: string[]) =>
    Array.from({ length: Math.max(left.length, right.length) }, (_, i) =>
      i < right.length
        ? pad(left[i] ?? "", leftWidth) + gap + right[i]
        : left[i],
    );
  // Give session and caller identifiers about 48 cells per group on wide terminals.
  const identification =
    width >= 96
      ? sideBySide(
          detailGroup("Session / run", identity, leftWidth),
          detailGroup("Caller / dispatcher", origin, rightWidth, 13),
        )
      : [
          ...detailGroup("Session / run", identity, width),
          ...detailGroup(
            "Caller / dispatcher",
            origin,
            width,
            width >= 28 ? 13 : 0,
          ),
        ];
  const worktree = worktreeRows(session);
  const directoryLabelWidth = width >= 32 ? 14 : 0;
  return [
    ...contextSummary(session.contextWindow, width),
    ...identification,
    ...detailGroup(
      "Directories",
      directoryFields(session),
      width,
      directoryLabelWidth,
    ),
    ...(worktree.length
      ? ["", ...detailGroup("Worktree", worktree, width, directoryLabelWidth)]
      : []),
    "",
    ...detailRunFields(session, width, now, timestamps, today),
    "",
  ];
}

function keyboardGuide({ bindings = defaultBindings }: DashboardOptions) {
  const primary = (action: ShortcutAction) =>
    keyLabel(bindings.byAction[action][0] ?? "");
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
  type OfferHint = (group: string[], hint: string, first?: boolean) => void;

  function overviewHints(
    navigation: string[],
    filters: string[],
    tools: string[],
    offer: OfferHint,
    filtered: boolean,
  ) {
    offer(tools, helpHint, true);
    offer(navigation, detailsHint);
    offer(filters, searchHint);
    if (filtered) offer(filters, clearHint);
    offer(navigation, `${movement} move`, true);
  }

  function detailsHints(
    navigation: string[],
    filters: string[],
    tools: string[],
    offer: OfferHint,
    width: number,
    expandable: boolean,
    sessions: boolean,
    worktree: boolean,
  ) {
    const back = `${primary("back")} back`;
    navigation.push(
      clip(back, width - (tools.length ? widthOf(tools.join("  ")) + 2 : 0)),
    );
    if (expandable)
      offer(
        navigation,
        `${bindings.byAction.toggleDetails.map(keyLabel).join("/")} toggle`,
      );
    if (sessions)
      offer(
        navigation,
        `${primary("previousSession")}/${primary("nextSession")} session`,
      );
    offer(navigation, `${movement} ${expandable ? "item" : "scroll"}`);
    offer(filters, modeHint);
    if (worktree && primary("copyPath"))
      offer(filters, `${primary("copyPath")} copy path`);
    const messageKeys = [primary("previousPrompt"), primary("nextPrompt")]
      .filter(Boolean)
      .join("/");
    if (messageKeys) offer(navigation, `${messageKeys} message`);
    offer(filters, `${primary("pageUp")}/${primary("pageDown")} page`);
    offer(tools, helpHint, true);
  }

  function footer(
    width: number,
    view: "overview" | "details",
    filtered: boolean,
    expandable: boolean,
    canStop: boolean,
    sessions = false,
    worktree = false,
  ) {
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
      if (widthOf(used) <= width) return;
      if (first) group.shift();
      else group.pop();
    }
    if (canStop) offer(tools, stopLabel, true);
    if (view === "overview")
      overviewHints(navigation, filters, tools, offer, filtered);
    else
      detailsHints(
        navigation,
        filters,
        tools,
        offer,
        width,
        expandable,
        sessions,
        worktree,
      );
    offer(tools, quitHint, true);
    if (view === "overview")
      for (const hint of filterHints) offer(filters, hint);
    const backWidth = view === "overview" ? 0 : widthOf(navigation[0]);
    return footerBar(width, left(), tools, helpHint, backWidth);
  }
  return { primary, footer };
}

function footerBar(
  width: number,
  left: string,
  tools: string[],
  helpHint: string,
  backWidth: number,
) {
  const right = tools.join("  ");
  const stopIndex = tools.indexOf(stopLabel);
  const hint = left || (right ? "" : clip(helpHint, width));
  return {
    line: footerLine(pad(hint, width - widthOf(right)) + right, width),
    settingsColumn: tools.includes(settingsLabel)
      ? width - widthOf(settingsLabel) + 1
      : undefined,
    stopColumn:
      stopIndex < 0
        ? undefined
        : width - widthOf(tools.slice(stopIndex).join("  ")) + 1,
    backWidth,
  };
}

const settingsLabel = "F2 settings";
const stopLabel = "F3 Stop";

const movementKeys = new Map([
  ["up", -1],
  ["k", -1],
  ["down", 1],
  ["j", 1],
]);

type StopControls = {
  canStop: (run: MonitorSession | undefined) => boolean;
  message: (run: MonitorSession | undefined) => string | undefined;
};

export function createDashboard(
  options: DashboardOptions = {},
  writeClipboard?: (sequence: string) => void,
) {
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
  let hasWorktrees = false;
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
  const expanded = new Set<string>();
  let focus: string | undefined;
  let metadataRows = 0;
  let items: TimelineItem[] = [];
  // Whether the last frame showed the final row, and from which offset.
  // Live text follows only while the reader has not scrolled since.
  let atEnd = true;
  let endScroll: number | undefined;
  // The snapshot drawn last. Only a new snapshot can bring new text.
  let shownView: Transcript | undefined;
  const headerHits = new Map<number, TimelineItem>();
  let cached:
    | {
        view?: Transcript;
        width: number;
        colors: boolean;
        mode: TranscriptMode;
        today: number;
        second: number;
        status: string;
        finish?: string;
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
    focus = undefined;
    items = [];
    atEnd = true;
    endScroll = undefined;
    shownView = undefined;
    cached = undefined;
  }

  function inspectedLayout(
    session: MonitorSession,
    now: number,
    width: number,
    today: number,
    transcript?: Transcript,
  ) {
    const sessionId = session.id;
    if (detailSessionId !== sessionId) resetDetailSession(sessionId);
    const view = transcript?.sessionId === sessionId ? transcript : undefined;
    const colors = process.env.NO_COLOR === undefined;
    if (
      cached?.width !== width ||
      cached.view !== view ||
      cached.mode !== mode ||
      cached.colors !== colors ||
      cached.status !== session.status ||
      cached.finish !== session.finishedAt ||
      (cached.layout.ticking && cached.second !== Math.floor(now / 1000)) ||
      cached.today !== today
    ) {
      cached = {
        width,
        mode,
        colors,
        today,
        second: Math.floor(now / 1000),
        status: session.status,
        finish: session.finishedAt,
        view,
        layout: transcriptLayout(
          view,
          width,
          colors,
          mode,
          expanded,
          timestamps,
          today,
          now,
          session,
        ),
      };
    }
    return cached.layout;
  }

  function reveal(item: TimelineItem) {
    focus = item.key;
    const start = metadataRows + item.start;
    if (start < scroll || start + 1 >= scroll + detailPageSize) scroll = start;
  }

  function toggle(item?: TimelineItem) {
    if (!item?.expandable) return;
    reveal(item);
    if (!expanded.delete(item.key)) expanded.add(item.key);
    cached = undefined;
  }

  function select(next: number) {
    index = Math.max(0, Math.min(next, visible.length - 1));
    selectedId = visible[index]?.id;
  }

  function refresh() {
    const needle = clean(query).normalize("NFC").toLowerCase();
    const status = statusFilters[statusIndex];
    visible = ordered.filter(
      (s) =>
        (status === "all" ||
          (status === "worktree"
            ? s.worktree !== undefined
            : s.status === status)) &&
        (harness === undefined || s.target === harness) &&
        (dispatcher === undefined || s.dispatcher === dispatcher) &&
        (caller === undefined || callerName(s) === caller) &&
        matchesSearch(s, needle),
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

  function searchKey(key: string, previous: NonNullable<typeof beforeSearch>) {
    if (key === "escape") {
      ({ query, selectedId, index, details } = previous);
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
  }

  function focusTimeline(step: number, key: string) {
    const byMessage = !step;
    const candidates = items.filter((item) =>
      byMessage ? item.message : item.expandable,
    );
    if (!candidates.length) return false;
    const current = items.find((item) => item.key === focus);
    const forward = step > 0 || key === "tab";
    const next = forward
      ? candidates.find((item) => item.start > (current?.start ?? -1))
      : candidates.findLast(
          (item) => item.start < (current?.start ?? Infinity),
        );
    if (next) reveal(next);
    else if (byMessage)
      reveal(forward ? candidates[0] : candidates[candidates.length - 1]);
    return true;
  }

  function pageStep(key: string) {
    const sectionRows =
      index < activeSessions.length
        ? activeRows
        : sessionRows.size - activeRows;
    const page = details ? detailPageSize : Math.max(1, sectionRows);
    return key === "pageup" ? -page : page;
  }

  function verticalKey(key: string) {
    const step = movementKeys.get(key) ?? 0;
    if (
      details &&
      (step || key === "tab" || key === "previoustab") &&
      focusTimeline(step, key)
    )
      return true;
    const distance =
      key === "pageup" || key === "pagedown" ? pageStep(key) : step;
    if (!distance) return false;
    if (details) scroll = Math.max(0, scroll + distance);
    else select(index + distance);
    return true;
  }

  function jumpToBoundary(first: boolean) {
    if (details) scroll = first ? 0 : Number.MAX_SAFE_INTEGER;
    else select(first ? 0 : visible.length - 1);
  }

  function jumpKey(key: string) {
    if (key === "home" || key === "end") {
      jumpToBoundary(key === "home");
      return true;
    }
    if (key === "previoussession" || key === "nextsession") {
      // Step through the filtered list, also while details stay open.
      select(index + (key === "nextsession" ? 1 : -1));
      return true;
    }
    return false;
  }

  function detailKey(key: string) {
    if (!details) return false;
    switch (key) {
      case "enter":
      case "p":
        if (detailSessionId === selectedId)
          toggle(items.find((item) => item.key === focus));
        return true;
      case "m":
        mode = mode === "Formatted" ? "Plain" : "Formatted";
        return true;
      case "copyPath": {
        const path = visible[index]?.worktree?.path;
        if (path)
          writeClipboard?.(
            `\x1b]52;c;${Buffer.from(path).toString("base64")}\x07`,
          );
        return true;
      }
      default:
        return false;
    }
  }

  function filterKey(key: string) {
    switch (key) {
      case "c":
        statusIndex = 0;
        harness = undefined;
        dispatcher = undefined;
        caller = undefined;
        query = "";
        break;
      case "f":
        statusIndex = (statusIndex + 1) % statusFilters.length;
        break;
      case "h":
        harness = cycle((s) => s.target, harness);
        break;
      case "d":
        dispatcher = cycle((s) => s.dispatcher, dispatcher);
        break;
      case "a":
        caller = cycle(callerName, caller);
        break;
      default:
        return false;
    }
    refresh();
    return true;
  }

  function viewKey(key: string) {
    if (key === "escape" || key === "left") {
      details = false;
    } else if (key === "/") {
      beforeSearch = { query, selectedId, index, details };
      details = false;
    } else if (
      (key === "right" || key === "enter") &&
      !details &&
      visible.length
    ) {
      details = true;
    } else if (details || !filterKey(key)) return;
    scroll = 0;
    if (!details && detailSessionId !== undefined) resetDetailSession();
  }

  function key(key: string) {
    if (help) {
      if (help.key(key)) help = undefined;
      return;
    }
    if (beforeSearch) return searchKey(key, beforeSearch);
    if (key === "?") {
      help = createKeyboardHelp();
      return;
    }
    if (verticalKey(key) || jumpKey(key) || detailKey(key)) return;
    viewKey(key);
  }

  function withinContent(x: number) {
    return x >= firstContentColumn && x <= lastContentColumn;
  }

  function clickDetails({ x, y }: MonitorMouseEvent) {
    const item = headerHits.get(y);
    if (item && detailSessionId === selectedId && withinContent(x)) {
      toggle(item);
      return;
    }
    if (
      jumpHit &&
      y === jumpHit.row &&
      x >= jumpHit.start &&
      x <= jumpHit.end
    ) {
      scroll = Number.MAX_SAFE_INTEGER;
      return;
    }
    if (y === backRow && x >= 1 && x <= backWidth) key("left");
  }

  function clickSession({ x, y }: MonitorMouseEvent) {
    if (x < firstContentColumn || x > lastContentColumn) return;
    const id = sessionRows.get(y);
    if (!id) return;
    const next = visible.findIndex((session) => session.id === id);
    if (next >= 0) {
      select(next);
      key("right");
    }
  }

  function footerClicked(
    { x, y }: MonitorMouseEvent,
    hit: typeof settingsFooter,
    label: string,
  ) {
    return (
      hit && y === hit.row && x >= hit.column && x < hit.column + label.length
    );
  }

  function wheel(up: boolean) {
    if (details) scroll = Math.max(0, scroll + (up ? -1 : 1));
    else key(up ? "up" : "down");
  }

  function click(event: MonitorMouseEvent) {
    if (footerClicked(event, stopFooter, stopLabel)) return "stop";
    if (footerClicked(event, settingsFooter, settingsLabel)) return "settings";
    if (details) clickDetails(event);
    else clickSession(event);
  }

  function mouse(event: MonitorMouseEvent) {
    if (options.mouseEnabled === false) return;
    if (help) {
      if (help.mouse(event)) help = undefined;
      return;
    }
    if (beforeSearch) return;
    if (event.kind !== "click") return wheel(event.kind === "wheelUp");
    return click(event);
  }

  function prepareFrame(sessions: MonitorSession[]) {
    if (sessions !== previousSnapshot) {
      previousSnapshot = sessions;
      ordered = groupConversations(sessions).sort(sessionOrder);
      hasWorktrees = ordered.some((session) => session.worktree !== undefined);
      refresh();
    }
    sessionRows.clear();
    headerHits.clear();
    activeRows = 0;
    settingsFooter = undefined;
    stopFooter = undefined;
    backRow = 0;
    jumpHit = undefined;
  }

  function dashboardFrame(width: number, height: number) {
    return {
      width,
      height,
      lines: [] as string[],
      ...terminalFrame(width, height),
    };
  }

  type Frame = ReturnType<typeof dashboardFrame>;

  function drawHeading(
    { width, height, framed, inside, lines, row }: Frame,
    source: string,
    inspecting: boolean,
  ) {
    const sourceLabel = clean(source);
    const sourceBelow =
      framed && widthOf(`╭─ TAUBE MONITOR ─ ${sourceLabel} ─╮`) > width;
    if (height >= 5)
      lines.push(rule("TAUBE MONITOR", sourceBelow ? "" : sourceLabel, width));
    if (sourceBelow) lines.push(row(clip(sourceLabel, inside)));
    if (inspecting && height >= 3)
      lines.push(
        width >= widthOf(`Session details · ${mode}`)
          ? rule("Session details", mode, width, framed)
          : clip(mode, width),
      );
    return sourceBelow;
  }

  function filterEntries() {
    const entries: [string, string][] = [];
    if (statusIndex) entries.push(["Status", statusFilters[statusIndex]]);
    if (harness !== undefined) entries.push(["Harness", harness]);
    if (dispatcher !== undefined) entries.push(["Dispatcher", dispatcher]);
    if (caller !== undefined) entries.push(["Caller", clean(caller)]);
    if (query && !beforeSearch) entries.push(["Search", query]);
    return entries;
  }

  function drawFilters(
    { inside, lines, row }: Frame,
    entries: ReturnType<typeof filterEntries>,
    inspecting: boolean,
    contentEnd: number,
  ) {
    const filtered = Boolean(entries.length || query || beforeSearch);
    const feedback =
      filtered && !inspecting
        ? `${visible.length}/${ordered.length} visible`
        : "";
    const room = contentEnd - lines.length - (inspecting ? 1 : 4);
    if (room > 0)
      lines.push(
        ...filterLines(entries, inside, feedback).slice(0, room).map(row),
      );
    return { filtered, hasAppliedFilter: entries.length > 0 || Boolean(query) };
  }

  function stopMessageRows(
    { width, inside, lines }: Frame,
    bodyEnd: number,
    message?: string,
  ) {
    if (!message || width < 2 || beforeSearch) return [];
    return wrapText(message, inside).slice(
      0,
      Math.max(0, bodyEnd - lines.length - 1),
    );
  }

  function bodyLayout(
    frame: Frame,
    sourceBelow: boolean,
    inspecting: boolean,
    selected: MonitorSession | undefined,
    stopControls?: StopControls,
  ) {
    const { height, framed, lines, row } = frame;
    const entries = filterEntries();
    const showFooter =
      height >= 3 || (beforeSearch !== undefined && height >= 2);
    const bodyEnd = height - Number(showFooter) - Number(framed);
    const messageRows = stopMessageRows(
      frame,
      bodyEnd,
      stopControls?.message(selected),
    );
    const contentEnd = bodyEnd - messageRows.length;
    const { filtered, hasAppliedFilter } = drawFilters(
      frame,
      entries,
      inspecting,
      contentEnd,
    );
    const remaining = contentEnd - lines.length;
    const spaced = !inspecting && height >= 14 && remaining >= 10;
    const topSpace = spaced && !sourceBelow;
    if (topSpace) lines.push(row(""));
    const capacity = remaining - Number(topSpace) - Number(spaced);
    return {
      capacity,
      contentEnd,
      messageRows,
      showFooter,
      filtered,
      hasAppliedFilter,
      spaced,
    };
  }

  function positionTranscript(
    nextItems: TimelineItem[],
    prefix: number,
    transcript?: Transcript,
  ) {
    // Follow live text while the reader sits at the end. A resize, toggle
    // or mode change keeps the reader's place instead.
    const fresh = transcript !== shownView;
    const shownReady = shownView?.kind === "ready";
    shownView = transcript;
    if (fresh && endScroll === scroll && shownReady)
      scroll = Number.MAX_SAFE_INTEGER;
    else if (items !== nextItems || metadataRows !== prefix) {
      const top = scroll - metadataRows;
      const previous = items.find(
        (item) => item.start <= top && top <= item.end,
      );
      const current =
        previous && nextItems.find((item) => item.key === previous.key);
      if (previous && current)
        scroll =
          prefix + Math.min(current.end, current.start + top - previous.start);
    }
    metadataRows = prefix;
    items = nextItems;
    if (!items.some((item) => item.key === focus))
      focus =
        items.find((item) => item.expandable)?.key ??
        items.find((item) => item.message)?.key;
  }

  function markFocus(
    inside: number,
    window: string[],
    item: TimelineItem,
    offset: number,
  ) {
    if (
      inside >= 3 &&
      item.key === focus &&
      offset >= 0 &&
      offset < window.length
    )
      window[offset] =
        paint("›", "focus") +
        " " +
        paint(clip(Bun.stripANSI(window[offset]), inside - 2), "edge");
  }

  function markTranscriptRows({ inside, lines }: Frame, window: string[]) {
    for (const item of items) {
      const offset = metadataRows + item.start - scroll;
      if (item.expandable) {
        for (
          let i = Math.max(0, offset);
          i < Math.min(window.length, metadataRows + item.end - scroll);
          i++
        )
          headerHits.set(lines.length + i + 1, item);
      }
      markFocus(inside, window, item, offset);
    }
  }

  function appendJump(
    { inside, lines }: Frame,
    window: string[],
    jump: string,
    jumpKey: string,
    arrow: string,
  ) {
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

  function jumpHint() {
    // While the end lies below, the bottom row shows a centered jump.
    const jumpKey = guide.primary("lastLine");
    // The key label may already show the arrow, as for ⇧↓.
    const arrow = jumpKey.includes("↓") ? "" : "↓ ";
    const jump = ` ${arrow}${jumpKey} latest `;
    return { jump, jumpKey, arrow };
  }

  function drawDetails(
    frame: Frame,
    selected: MonitorSession,
    capacity: number,
    now: number,
    today: number,
    transcript?: Transcript,
  ) {
    const { inside, lines, row } = frame;
    const { jump, jumpKey, arrow } = jumpHint();
    const fits = widthOf(jump) <= inside;
    const layout = inspectedLayout(selected, now, inside, today, transcript);
    const metadata = detailMetadata(selected, inside, now, timestamps, today);
    // Keep the session header in place while turns scroll beneath it,
    // as long as enough rows remain for reading the turns.
    const pinned = capacity - metadata.length >= minimumTurnRows;
    const prefix = pinned ? 0 : metadata.length;
    const room = capacity - (pinned ? metadata.length : 0);
    const reserve = fits && room > 2;
    detailPageSize = Math.max(1, room - Number(reserve));
    positionTranscript(layout.items, prefix, transcript);
    if (pinned) lines.push(...metadata.map(row));
    const content = pinned ? layout.rows : metadata.concat(layout.rows);
    scroll = Math.min(scroll, Math.max(0, content.length - room));
    atEnd = scroll + room >= content.length;
    endScroll = atEnd ? scroll : undefined;
    const shown = room - Number(reserve && !atEnd);
    const window = content.slice(scroll, scroll + shown);
    markTranscriptRows(frame, window);
    if (shown < room) appendJump(frame, window, jump, jumpKey, arrow);
    lines.push(...window.map(row));
  }

  function showSessionDates(today: number) {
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
            dated(runStart(session)) ||
            (session.status !== "running" && dated(session.finishedAt)),
        ),
      };
    }
    return dateColumns.show;
  }

  function drawOverview(
    { inside, lines, row }: Frame,
    selected: MonitorSession | undefined,
    { capacity, spaced, hasAppliedFilter }: ReturnType<typeof bodyLayout>,
    now: number,
    today: number,
  ) {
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
        showSessionDates(today),
        hasWorktrees,
      ),
      headers: capacity >= 8 && inside >= 14,
      filtered: hasAppliedFilter,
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

  function drawFooter(
    { width, lines }: Frame,
    view: "overview" | "details",
    filtered: boolean,
    selected: MonitorSession | undefined,
    stopControls?: StopControls,
  ) {
    const bar = guide.footer(
      width,
      view,
      filtered,
      items.some((item) => item.expandable),
      stopControls?.canStop(selected) ?? false,
      visible.length > 1,
      selected?.worktree !== undefined,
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

  function drawBackground(
    frame: Frame,
    source: string,
    now: number,
    transcript?: Transcript,
    stopControls?: StopControls,
  ) {
    const { lines, inset, inside, row, framed, bottom, width } = frame;
    const selected = visible[index];
    const inspecting = details && selected !== undefined;
    const sourceBelow = drawHeading(frame, source, inspecting);
    firstContentColumn = inset + 1;
    lastContentColumn = inset + inside;
    const body = bodyLayout(
      frame,
      sourceBelow,
      inspecting,
      selected,
      stopControls,
    );
    const today = localCalendarDay(new Date(now));
    if (inspecting)
      drawDetails(frame, selected, body.capacity, now, today, transcript);
    else drawOverview(frame, selected, body, now, today);
    while (lines.length < body.contentEnd) lines.push(row(""));
    lines.push(...body.messageRows.map((line) => row(paint(line, "title"))));
    if (framed) lines.push(bottom());
    if (beforeSearch)
      lines.push(
        paint(searchPrompt(query, width, guide.primary("search")), "title"),
      );
    else if (body.showFooter)
      drawFooter(
        frame,
        inspecting ? "details" : "overview",
        body.filtered,
        selected,
        stopControls,
      );
    return lines.map((line) => pad(line, width)).join("\n");
  }

  function render(
    sessions: MonitorSession[],
    source: string,
    columns: number,
    rows: number,
    now: number,
    transcript?: Transcript,
    showHelp = true,
    stopControls?: StopControls,
  ) {
    prepareFrame(sessions);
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
        pad(searchPrompt(query, width, guide.primary("search")), width),
        "title",
      );
    const background = drawBackground(
      dashboardFrame(width, height),
      source,
      now,
      transcript,
      stopControls,
    );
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
