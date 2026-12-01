import { type Session, statuses } from "./events.ts";
import { formatJson, formatJsonFences } from "./json-presentation.ts";
import {
  type ColumnName,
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
  selectedRow,
  selectionMarker,
  terminalFrame,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";
import type { Transcript } from "./turns.ts";

export type MonitorSession = Session & {
  requestId?: string;
  dispatcher?: string;
  cwd?: string;
  contextWindow?: { used: number; size: number };
  startedAt?: string;
  finishedAt?: string;
  exitCode?: number;
  model?: string;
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

function filterLines(entries: [string, string][], width: number) {
  const lines: string[] = [];
  for (const [label, raw] of entries) {
    const value = clean(raw);
    const chip = clip(
      `${label} ${clipMiddle(value, Math.max(1, Math.min(36, width - label.length - 1)))}`,
      width,
    );
    const previous = lines.at(-1);
    if (previous && widthOf(previous) + 3 + widthOf(chip) <= width)
      lines[lines.length - 1] = `${previous}   ${chip}`;
    else lines.push(chip);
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

function summary(sessions: MonitorSession[], visible: number, width: number) {
  const counts = { running: 0, completed: 0, failed: 0, interrupted: 0 };
  for (const session of sessions) counts[session.status]++;
  const badge = `${visible}/${sessions.length}${width >= 28 ? " visible" : ""}`;
  for (const names of [
    statuses,
    ["run", "done", "fail", "stop"],
    ["R", "C", "F", "I"],
  ]) {
    const parts = statuses.map((s, i) => `${counts[s]} ${names[i]}`);
    const labels = [`${sessions.length} total`, ...parts].join("  ");
    if (widthOf(labels) + 2 + badge.length <= width)
      return pad(labels, width - badge.length) + badge;
  }
  return clip(badge, width);
}

function finishTime(session: MonitorSession) {
  const stamp = Date.parse(session.finishedAt ?? "");
  return Number.isFinite(stamp) ? stamp : -Infinity;
}

function sessionOrder(a: MonitorSession, b: MonitorSession) {
  const group = Number(b.status === "running") - Number(a.status === "running");
  if (group) return group;
  if (a.status !== "running") {
    const newest = finishTime(b) - finishTime(a);
    if (newest) return newest;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function localTime(stamp?: string) {
  const date = new Date(stamp ?? "");
  if (!Number.isFinite(date.getTime())) return "—";
  return [date.getHours(), date.getMinutes()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

function requestOrSessionId(session: MonitorSession) {
  return clean(session.requestId ?? "").trim() || clean(session.id);
}

type Column = {
  title: string;
  width: number;
  value: (session: MonitorSession) => string;
  fit?: (text: string, width: number) => string;
  status?: boolean;
};

function clipPath(value: string, width: number) {
  return widthOf(value) <= width ? value : `…${tail(value, width - 1)}`;
}

const minimumWidths = {
  started: 7,
  finished: 8,
  duration: 8,
  session: 7,
  dispatcher: 10,
  harness: 7,
  status: 4,
  directory: 4,
} as const;
type ColumnSize = [ColumnName, number];

function defaultColumnSizes(width: number) {
  const timing: ColumnSize[] = [];
  if (width >= 20) timing.push(["started", width >= 88 ? 7 : 5]);
  if (width >= 38) timing.push(["finished", width >= 88 ? 8 : 5]);
  if (width >= 28) timing.push(["duration", width < 38 ? 7 : 8]);
  const wide = width >= 76;
  const extra = Math.max(0, width - 76);
  const metadata: ColumnSize[] = [];
  if (wide) metadata.push(["dispatcher", 6 + Math.floor(extra / 5)]);
  if (width >= 60) metadata.push(["harness", 8 + Math.floor(extra / 5)]);
  if (width >= 14) metadata.push(["status", wide ? 11 : 4]);
  let room = Math.max(1, width - 2);
  for (const [, cells] of [...timing, ...metadata]) room -= cells + 1;
  if (width >= 47) {
    const sessionWidth = wide
      ? 12 + Math.floor((extra * 3) / 10)
      : Math.ceil((room - 1) / 2);
    metadata.push(["directory", room - 1 - sessionWidth]);
    room = sessionWidth;
  }
  return [...timing, ["session", room] as ColumnSize, ...metadata];
}

// The configured order also decides which columns survive a narrow terminal.
function configuredColumnSizes(width: number, names: readonly ColumnName[]) {
  let room = Math.max(1, width - 2);
  const sizes: ColumnSize[] = [];
  for (const name of names) {
    const available = room - Number(sizes.length > 0);
    if (sizes.length && available < minimumWidths[name]) break;
    const cells = Math.min(available, minimumWidths[name]);
    sizes.push([name, cells]);
    room = available - cells;
  }
  const status = sizes.find(([name]) => name === "status");
  if (status && room >= 7) {
    status[1] += 7;
    room -= 7;
  }
  const weight = (name: ColumnName) =>
    name === "directory"
      ? 3
      : name === "session"
        ? 2
        : name === "dispatcher" || name === "harness"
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

const shortStatus = {
  running: "RUN",
  completed: "DONE",
  failed: "FAIL",
  interrupted: "STOP",
};

function sessionColumns(
  width: number,
  now: number,
  names?: readonly ColumnName[],
): Column[] {
  const sizes = names
    ? configuredColumnSizes(width, names)
    : defaultColumnSizes(width);
  return sizes.map(([name, cells]) => sessionColumn(name, cells, now));
}

function sessionColumn(name: ColumnName, cells: number, now: number): Column {
  const column = { width: cells };
  switch (name) {
    case "started":
      return {
        ...column,
        title: cells >= 7 ? "Started" : "Start",
        value: (s) => localTime(s.startedAt),
      };
    case "finished":
      return {
        ...column,
        title: cells >= 8 ? "Finished" : "End",
        value: (s) =>
          localTime(s.status === "running" ? undefined : s.finishedAt),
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
        title: cells >= 7 ? "Session" : "ID",
        value: requestOrSessionId,
        fit: clipMiddle,
      };
    case "dispatcher":
      return {
        ...column,
        title: cells >= 10 ? "Dispatcher" : "Disp.",
        value: (s) => clean(s.dispatcher ?? "—"),
        fit: clipMiddle,
      };
    case "harness":
      return { ...column, title: "Harness", value: (s) => clean(s.target) };
    case "status":
      return {
        ...column,
        title: cells >= 6 ? "Status" : "Stat",
        value: (s) => (cells >= 11 ? s.status : shortStatus[s.status]),
        status: true,
      };
    case "directory":
      return {
        ...column,
        title: cells >= 9 ? "Directory" : "Dir",
        value: (s) => clean(s.cwd ?? "") || "—",
        fit: clipPath,
      };
  }
}

function sessionRow(
  columns: Column[],
  session?: MonitorSession,
  selected = false,
) {
  const cells = columns.map(({ title, width, value, fit = clip, status }) => {
    const cell = pad(
      session ? fit(value(session), width) : clip(title, width),
      width,
    );
    return session && !selected && status ? paint(cell, session.status) : cell;
  });
  const line = selectionMarker(selected) + cells.join(" ");
  if (!session) return line;
  return selectedRow(line, selected);
}

type SessionLayout = {
  width: number;
  columns: Column[];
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
    { width, columns, headers, filtered, markSession }: SessionLayout,
  ) {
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
      const label = clip(title, width);
      const count = clip(badge, width - widthOf(label) - 2);
      lines.push(paint(label, "title") + (count ? `  ${count}` : ""));
    }
    if (columnHead) lines.push(sessionRow(columns));
    if (!sessions.length)
      lines.push(clip(filtered ? "No matching sessions" : empty, width));
    for (let i = first; i < Math.min(sessions.length, first + slots); i++) {
      markSession(lines.length, sessions[i]);
      lines.push(
        width <= 2
          ? clip(columns[0].value(sessions[i]), width)
          : sessionRow(columns, sessions[i], i === focus),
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

function transcriptLines(
  view: Transcript | undefined,
  width: number,
  colors: boolean,
  mode: TranscriptMode,
) {
  if (view?.kind !== "ready") {
    const messages = {
      loading: "Loading turns…",
      unavailable: "Turn history unavailable for this older session.",
      unsupported: "Installed Taube does not support sessions turns.",
      error: "Unable to read session turns.",
    };
    return wrapLine(messages[view?.kind ?? "loading"], width);
  }
  const rows: string[] = [];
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
  if (!view.turns.length) return [...rows, ...wrapLine("No turns yet.", width)];

  for (const turn of view.turns) {
    if (rows.length) rows.push("");
    const time =
      clean(turn.startedAt) +
      (turn.finishedAt ? ` → ${clean(turn.finishedAt)}` : "");
    for (const line of wrapLine(
      `Turn ${turn.number} · ${turn.status} · ${time}`,
      width,
    )) {
      rows.push(paint(line, turn.status));
    }
    if (turn.messageId)
      rows.push(...wrapLine(`Message ${clean(turn.messageId)}`, width));
    for (const [role, text] of [
      ["Prompt", turn.prompt],
      ["Answer", turn.response],
    ] as const) {
      rows.push(paint(clip(role, width), "title"));
      for (const line of turnText(text, width, mode, colors)) rows.push(line);
    }
  }
  return rows;
}

function detailLines(
  session: MonitorSession,
  width: number,
  now: number,
  transcript: string[],
) {
  const context = session.contextWindow;
  const tokens = (n: number) => n.toLocaleString("en-US");
  const harness = [
    ["Harness", session.target],
    ["Model", session.model],
    ["Effort", session.effort],
    [
      "Context",
      context
        ? `${tokens(context.used)} / ${tokens(context.size)} tokens (${Math.round((context.used / context.size) * 100)}%)`
        : "—",
    ],
  ] as const;
  const status = [
    ["Status", session.status],
    ["Duration", elapsed(session, now)],
    ["Started", session.startedAt],
    ["Finished", session.finishedAt],
    ["Exit code", session.exitCode],
  ] as const;
  const identifiers = [
    ["Request ID", session.requestId],
    ["Dispatcher", session.dispatcher],
  ] as const;
  const fields = (
    entries: readonly (readonly [string, string | number | undefined])[],
    columns: number,
    labelWidth = columns >= 28 ? 11 : 0,
  ) =>
    entries.flatMap(([label, value]) =>
      value === undefined
        ? []
        : wrapText(
            `${label.padEnd(labelWidth)} ${clean(String(value))}`,
            columns,
          ),
    );

  let metadata: string[];
  // A framed 80-column terminal has 76 cells available for details.
  if (width >= 76) {
    const gap = "   ";
    const leftWidth = Math.ceil((width - gap.length) / 2);
    const left = fields(harness, leftWidth, 8);
    const right = fields(status, width - gap.length - leftWidth, 9);
    metadata = Array.from(
      { length: Math.max(left.length, right.length) },
      (_, i) =>
        i < right.length
          ? pad(left[i] ?? "", leftWidth) + gap + right[i]
          : left[i],
    );
  } else {
    metadata = fields([...harness, ...status], width);
  }

  return [
    ...wrapText(`Session ${clean(session.id)}`, width),
    ...(session.cwd
      ? wrapText(`Working directory ${clean(session.cwd)}`, width)
      : []),
    ...fields(identifiers, width),
    ...metadata,
    "",
    ...transcript,
  ];
}

const keyLabels = new Map([
  ["Up", "↑"],
  ["Down", "↓"],
  ["Left", "←"],
  ["Right", "→"],
  ["PageUp", "PgUp"],
  ["PageDown", "PgDn"],
]);

const helpActions = [
  ["help", "Toggle keyboard help"],
  ["moveUp", "Previous session or scroll up"],
  ["moveDown", "Next session or scroll down"],
  ["statusFilter", "Cycle status filter"],
  ["harnessFilter", "Cycle harness"],
  ["dispatcherFilter", "Cycle dispatcher"],
  ["search", "Search session ID, request ID, dispatcher or harness"],
  ["clearFilters", "Clear all filters"],
  ["openDetails", "Open session details"],
  ["toggleDetails", "Open or close session details"],
  ["back", "Return to the previous view"],
  ["transcriptMode", "Switch between Formatted and Plain in session details"],
  ["pageUp", "Page up in details"],
  ["pageDown", "Page down in details"],
  ["firstLine", "Jump to first line in details"],
  ["lastLine", "Jump to last line in details"],
  ["quit", "Quit outside search"],
] as const satisfies readonly [ShortcutAction, string][];

function keyboardGuide(bindings = defaultBindings) {
  const label = (key: string) => keyLabels.get(key) ?? key;
  const primary = (action: ShortcutAction) =>
    label(bindings.byAction[action][0]);
  const help = [
    ...helpActions.map(
      ([action, description]) =>
        `${bindings.byAction[action].map(label).join(" / ")}  ${description}`,
    ),
    "Search: type to filter · Backspace erases · Enter saves · Esc cancels",
    "Esc  Close help or details",
    "Ctrl+C  Quit anytime",
    "F2  Open settings",
    "Click a session to open details or click ← back to return",
    "Wheel  Move selection or scroll details and help",
  ];
  const movement = `${primary("moveUp")}/${primary("moveDown")}`;
  const helpHint = `${primary("help")} help`;
  const searchHint = `${primary("search")} search`;
  const detailsHint = `${primary("openDetails")} details`;
  const modeHint = `${primary("transcriptMode")} mode`;
  const quitHint = `${primary("quit")} quit`;
  const filterHints = `${primary("statusFilter")} status  ${primary("harnessFilter")} harness  ${primary("dispatcherFilter")} dispatcher`;
  const clearHint = `${primary("clearFilters")} clear`;
  return {
    primary,
    help,
    movement,
    helpHint,
    searchHint,
    detailsHint,
    modeHint,
    quitHint,
    filterHints,
    clearHint,
  };
}

const settingsLabel = "F2 settings";

export function createDashboard(options: DashboardOptions = {}) {
  let guide = keyboardGuide(options.bindings);
  let settingsFooter: { row: number; column: number } | undefined;

  function configure(next: DashboardOptions) {
    options = next;
    guide = keyboardGuide(next.bindings);
  }
  let previousSnapshot: MonitorSession[] | undefined;
  let ordered: MonitorSession[] = [];
  let visible: MonitorSession[] = [];
  let statusIndex = 0;
  let harness: string | undefined;
  let dispatcher: string | undefined;
  let query = "";
  let beforeSearch:
    | {
        query: string;
        selectedId?: string;
        index: number;
        details: boolean;
        helping: boolean;
      }
    | undefined;
  let index = 0;
  let selectedId: string | undefined;
  let activeSessions: MonitorSession[] = [];
  let finishedSessions: MonitorSession[] = [];
  const drawActive = createSection("Active sessions", "No active sessions");
  const drawFinished = createSection(
    "Finished sessions",
    "No finished sessions",
  );
  let details = false;
  let mode: TranscriptMode = "Formatted";
  let helping = false;
  let scroll = 0;
  let pageSize = 1;
  const sessionRows = new Map<number, string>();
  let firstSessionColumn = 1;
  let lastSessionColumn = 0;
  let backRow = 0;
  const backLabel = "← back";
  let detailSessionId: string | undefined;
  const wrapped = new WeakMap<
    Transcript,
    { width: number; colors: boolean; mode: TranscriptMode; lines: string[] }
  >();

  function inspectedSessionId() {
    return details && !helping && !beforeSearch ? selectedId : undefined;
  }

  function inspectedLines(
    session: MonitorSession,
    width: number,
    now: number,
    transcript?: Transcript,
  ) {
    if (detailSessionId !== session.id) scroll = 0;
    detailSessionId = session.id;
    const view = transcript?.sessionId === session.id ? transcript : undefined;
    const colors = process.env.NO_COLOR === undefined;
    let cached = view && wrapped.get(view);
    if (
      cached?.width !== width ||
      cached.mode !== mode ||
      cached.colors !== colors
    ) {
      cached = {
        width,
        mode,
        colors,
        lines: transcriptLines(view, width, colors, mode),
      };
      if (view) wrapped.set(view, cached);
    }
    return detailLines(session, width, now, cached.lines);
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
        (!needle ||
          [s.id, s.requestId, s.dispatcher, s.target].some(
            (v) =>
              v !== undefined &&
              clean(v).normalize("NFC").toLowerCase().includes(needle),
          )),
    );
    const firstFinished = visible.findIndex((s) => s.status !== "running");
    const split = firstFinished < 0 ? visible.length : firstFinished;
    activeSessions = visible.slice(0, split);
    finishedSessions = visible.slice(split);
    const found = visible.findIndex((s) => s.id === selectedId);
    select(found < 0 ? index : found);
    if (!visible.length) details = false;
  }

  function cycle(field: "target" | "dispatcher", current?: string) {
    const values = [
      ...new Set(
        ordered
          .map((s) => s[field])
          .filter((v): v is string => v !== undefined),
      ),
    ].sort();
    if (current === undefined) return values[0];
    const position = values.indexOf(current);
    return position < 0 ? undefined : values[position + 1];
  }

  function key(key: string) {
    if (beforeSearch) {
      if (key === "escape") {
        ({ query, selectedId, index, details, helping } = beforeSearch);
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
    const step =
      key === "up" || key === "k" ? -1 : key === "down" || key === "j" ? 1 : 0;
    if (step) {
      if (helping || details) scroll = Math.max(0, scroll + step);
      else select(index + step);
      return;
    }
    if (details && !helping) {
      if (key === "m") {
        mode = mode === "Formatted" ? "Plain" : "Formatted";
        return;
      }
      if (key === "pageup" || key === "pagedown") {
        scroll = Math.max(
          0,
          scroll + (key === "pageup" ? -pageSize : pageSize),
        );
        return;
      }
      if (key === "home" || key === "end") {
        scroll = key === "home" ? 0 : Number.MAX_SAFE_INTEGER;
        return;
      }
    }
    if (key === "?") helping = !helping;
    else if (key === "escape" || key === "left") {
      if (helping) helping = false;
      else details = false;
    } else if (key === "/") {
      beforeSearch = { query, selectedId, index, details, helping };
      helping = false;
      details = false;
    } else if (key === "c") {
      statusIndex = 0;
      harness = undefined;
      dispatcher = undefined;
      query = "";
      refresh();
    } else if (!helping && ["f", "h", "d"].includes(key)) {
      if (key === "f") statusIndex = (statusIndex + 1) % statusFilters.length;
      if (key === "h") harness = cycle("target", harness);
      if (key === "d") dispatcher = cycle("dispatcher", dispatcher);
      refresh();
    } else if (key === "right" && !details && !helping && visible.length)
      details = true;
    else if (key === "enter" && !helping && visible.length) details = !details;
    else return;
    scroll = 0;
  }

  function mouse(event: MonitorMouseEvent) {
    if (beforeSearch) return;
    if (
      event.kind === "click" &&
      settingsFooter &&
      event.y === settingsFooter.row &&
      event.x >= settingsFooter.column &&
      event.x < settingsFooter.column + settingsLabel.length
    )
      return "settings";
    if (event.kind !== "click") {
      key(event.kind === "wheelUp" ? "up" : "down");
      return;
    }
    if (details || helping) {
      if (event.y === backRow && event.x >= 1 && event.x <= widthOf(backLabel))
        key("left");
      return;
    }
    if (event.x < firstSessionColumn || event.x > lastSessionColumn) return;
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
  ) {
    if (sessions !== previousSnapshot) {
      previousSnapshot = sessions;
      ordered = [...sessions].sort(sessionOrder);
      refresh();
    }
    const {
      primary,
      help,
      movement,
      helpHint,
      searchHint,
      detailsHint,
      modeHint,
      quitHint,
      filterHints,
      clearHint,
    } = guide;
    sessionRows.clear();
    settingsFooter = undefined;
    backRow = 0;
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
    if (height >= 5) lines.push(rule("TAUBE MONITOR", clean(source), width));
    if (height >= 9) lines.push(row(summary(sessions, visible.length, inside)));
    const selected = visible[index];
    const inspecting = details && selected !== undefined;
    const entries: [string, string][] = [];
    if (statusIndex) entries.push(["Status", statusFilters[statusIndex]]);
    if (harness !== undefined) entries.push(["Harness", harness]);
    if (dispatcher !== undefined) entries.push(["Dispatcher", dispatcher]);
    if (query && !beforeSearch) entries.push(["Search", query]);
    if ((helping || inspecting) && height >= 3)
      lines.push(
        helping
          ? rule("Keyboard help", "", width, framed)
          : width >= widthOf(`Session details · ${mode}`)
            ? rule("Session details", mode, width, framed)
            : clip(mode, width),
      );
    const footer = height >= 3 || (beforeSearch !== undefined && height >= 2);
    const room = height - lines.length - Number(footer) - Number(framed);
    const filterRoom = room - (helping || inspecting ? 1 : 4);
    if (filterRoom > 0)
      lines.push(
        ...filterLines(entries, inside)
          .slice(0, filterRoom)
          .map((text) => row(paint(text, "title"))),
      );
    const capacity = height - lines.length - Number(footer) - Number(framed);
    if (helping || inspecting) {
      pageSize = Math.max(1, capacity);
      const content = helping
        ? help.flatMap((line) => wrapLine(line, inside))
        : inspectedLines(selected, inside, now, transcript);
      scroll = Math.min(scroll, Math.max(0, content.length - capacity));
      lines.push(...content.slice(scroll, scroll + capacity).map(row));
    } else {
      firstSessionColumn = inset + 1;
      lastSessionColumn = firstSessionColumn + inside - 1;
      const layout: SessionLayout = {
        markSession: (rowOffset, session) =>
          sessionRows.set(lines.length + rowOffset + 1, session.id),
        width: inside,
        columns: sessionColumns(inside, now, options.columns),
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
        : !selected || selected.status === "running"
          ? capacity
          : 0;
      if (top)
        lines.push(...drawActive(activeSessions, index, top, layout).map(row));
      if (top < capacity)
        lines.push(
          ...drawFinished(
            finishedSessions,
            index - activeSessions.length,
            capacity - top,
            layout,
          ).map(row),
        );
    }
    while (lines.length < height - Number(footer) - Number(framed))
      lines.push(row(""));
    if (framed) lines.push(bottom());
    if (beforeSearch)
      lines.push(paint(searchPrompt(query, width, primary("search")), "title"));
    else if (footer) {
      if (helping || inspecting) backRow = lines.length + 1;
      const backHint = `${backLabel}   ${primary("back")}/Esc`;
      const hints = helping
        ? [
            `${backHint}   ${movement} scroll   ${helpHint}   ${quitHint}`,
            `${backLabel}   ${helpHint}`,
            backLabel,
          ]
        : inspecting
          ? [
              `${backHint}   ${modeHint}   ${movement} scroll   ${helpHint}   ${quitHint}`,
              `${backLabel}   ${modeHint}   ${helpHint}`,
              `${backLabel}   ${modeHint}`,
              backLabel,
            ]
          : [
              `${movement} move  ${filterHints}  ${searchHint}  ${clearHint}  ${detailsHint}  ${helpHint}  ${quitHint}`,
              `${movement} move  ${filterHints}  ${searchHint}  ${clearHint}  ${detailsHint}  ${helpHint}`,
              `${searchHint}  ${clearHint}  ${detailsHint}  ${helpHint}`,
              `${searchHint}  ${helpHint}`,
              helpHint,
            ];
      const showSettings = width >= 32;
      const hintWidth = width - (showSettings ? settingsLabel.length + 2 : 0);
      const hint = clip(
        hints.find((text) => widthOf(text) <= hintWidth) ??
          hints[hints.length - 1],
        hintWidth,
      );
      if (showSettings) {
        settingsFooter = {
          row: lines.length + 1,
          column: width - settingsLabel.length + 1,
        };
        lines.push(
          footerLine(`${pad(hint, hintWidth)}  ${settingsLabel}`, width),
        );
      } else lines.push(footerLine(hint, width));
    }
    return lines.map((line) => pad(line, width)).join("\n");
  }
  return {
    render,
    configure,
    key,
    mouse,
    isSearching: () => beforeSearch !== undefined,
    inspectedSessionId,
  };
}
