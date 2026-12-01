import { posix, win32 } from "node:path";
import { type Session, statuses } from "./events.ts";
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
import type { Transcript } from "./turns.ts";

export type MonitorSession = Session & {
  acpSessionId?: string;
  requestId?: string;
  // Caller worktree root, or its cwd when dispatched outside a worktree.
  dispatcherProject?: string;
  dispatcherCwd?: string;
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

function projectName(session: MonitorSession) {
  const path = clean(session.dispatcherProject ?? "");
  if (!path) return "unknown";
  const paths = path.startsWith("/") ? posix : win32;
  return paths.basename(path) || paths.parse(path).root;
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
  harness: 7,
  status: 4,
  directory: 4,
} as const;
type ColumnSize = [ColumnName, number];

// Keep identity and caller project visible beside the target harness as space permits.
function defaultPriority(width: number): ColumnSize[] {
  return [
    ["session", 10],
    ["status", width >= 100 ? 13 : width >= 76 ? 11 : 4],
    ["harness", 7],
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
) {
  const priority = names
    ? names.map((name): ColumnSize => [name, minimumWidths[name]])
    : defaultPriority(width);
  let room = Math.max(1, width - 2);
  const sizes: ColumnSize[] = [];
  for (const [name, minimum] of priority) {
    const available = room - (sizes.length ? gap : 0);
    if (sizes.length && available < minimum) break;
    const cells = Math.min(available, minimum);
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
  const weight = (name: ColumnName) =>
    name === "directory"
      ? 3
      : name === "session" || name === "project" || name === "alias"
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
  names?: readonly ColumnName[],
) {
  const gap = width >= 100 ? 2 : 1;
  const sizes = columnSizes(width, names, gap);
  return {
    focusColumn: sizes.find(([name]) => name === "session")?.[0] ?? sizes[0][0],
    columns: sizes.map(([name, cells]) => sessionColumn(name, cells, now)),
    gap: " ".repeat(gap),
  };
}

function sessionColumn(name: ColumnName, cells: number, now: number): Column {
  const column = { width: cells, name };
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
        value: (s) => (cells >= 11 ? s.status : shortStatus[s.status]),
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
  const value = marked ? `${statusMarks[status]} ${text}` : text;
  return paint(value, focused ? "focus" : status);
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

const promptPreviewRows = 4;

// All offsets are relative to the transcript, with exclusive end positions.
type PromptFold = {
  turn: number;
  start: number;
  end: number;
  marker: number;
  focusedLabel: string[];
  idleLabel: string[];
};

function transcriptLayout(
  view: Transcript | undefined,
  width: number,
  colors: boolean,
  mode: TranscriptMode,
  expanded: ReadonlySet<number>,
  promptHint: ReturnType<typeof keyboardGuide>["promptHint"],
) {
  const folds: PromptFold[] = [];
  if (view?.kind !== "ready") {
    const messages = {
      loading: "Loading turns…",
      unavailable: "Turn history unavailable for this older session.",
      unsupported: "Installed Taube does not support sessions turns.",
      error: "Unable to read session turns.",
    };
    return { rows: wrapLine(messages[view?.kind ?? "loading"], width), folds };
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
  if (!view.turns.length) rows.push(...wrapLine("No turns yet.", width));

  function turnHeading(label: string, tone: "prompt" | "answer") {
    const title = clip(label, width, "");
    const ruleWidth = width - widthOf(title) - 1;
    return (
      paint(title, tone) +
      (ruleWidth > 0 ? ` ${paint("━".repeat(ruleWidth), "edge")}` : "")
    );
  }
  const promptHeading = turnHeading("Prompt", "prompt");
  const answerHeading = turnHeading("Answer", "answer");
  for (const turn of view.turns) {
    if (rows.length) rows.push("");
    const time =
      clean(turn.startedAt) +
      (turn.finishedAt ? ` → ${clean(turn.finishedAt)}` : "");
    const heading = `Turn ${turn.number}`;
    const state = ` · ${turn.status}`;
    if (widthOf(heading + state) <= width) {
      rows.push(
        `${paint(heading, "title")} · ${statusText(turn.status, turn.status)}`,
      );
    } else rows.push(...wrapLine(heading + state, width));
    rows.push(...wrapLine(time, width));
    if (turn.messageId)
      rows.push(...wrapLine(`Message ${clean(turn.messageId)}`, width));
    const promptIndent = width >= 8 ? "  " : "";
    const start = rows.length;
    rows.push(promptHeading);
    const prompt = turnText(
      turn.prompt,
      width - promptIndent.length,
      mode,
      colors,
    );
    const hidden = prompt.length - promptPreviewRows;
    const open = expanded.has(turn.number);
    const addContent = (line: string) =>
      rows.push(line ? promptIndent + line : "");
    if (hidden <= 0) {
      prompt.forEach(addContent);
    } else {
      if (!open) prompt.slice(0, promptPreviewRows).forEach(addContent);
      const marker = rows.length;
      const summary = open
        ? "Expanded"
        : `${hidden} ${hidden === 1 ? "line" : "lines"} hidden`;
      const verb = open ? "collapse" : "expand";
      const action = promptHint("togglePrompt", verb);
      const focusedLabel = wrapText(`› ${summary} · ${action}`, width);
      const idleLabel = wrapText(
        `  ${summary} · ${promptHint("nextPrompt", "to focus")}, ${action}`,
        width,
      );
      // Changing keyboard focus must not move any transcript content.
      for (let i = 0; i < Math.max(focusedLabel.length, idleLabel.length); i++)
        rows.push("");
      if (open) prompt.forEach(addContent);
      folds.push({
        turn: turn.number,
        start,
        end: rows.length,
        marker,
        focusedLabel,
        idleLabel,
      });
    }
    rows.push("", answerHeading);
    for (const line of turnText(turn.response, width, mode, colors))
      rows.push(line);
  }
  return { rows, folds };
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

function detailMetadata(session: MonitorSession, width: number, now: number) {
  const harness = [
    ["Harness", session.target, "harness"],
    ["Model", session.model],
    ["Effort", session.effort],
  ] as const;
  const status = [
    ["Status", session.status, session.status],
    ["Duration", elapsed(session, now)],
    ["Started", session.startedAt],
    ["Finished", session.finishedAt],
    ["Exit code", session.exitCode],
  ] as const;
  const identityAndPaths = [
    ["ACP session", session.acpSessionId ?? "—", "title"],
    ["Taube ID", session.id],
    ["Alias", session.requestId],
    ["Dispatcher", session.dispatcher],
    ["Project", session.dispatcherProject ?? "unknown", "project"],
    ["Caller cwd", session.dispatcherCwd ?? "unknown"],
    ["Target cwd", session.cwd],
  ] as const;
  const fields = (
    entries: readonly (readonly [string, string | number | undefined, Tone?])[],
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
    ...contextSummary(session.contextWindow, width),
    ...fields(identityAndPaths, width, width >= 56 ? 17 : width >= 28 ? 11 : 0),
    ...(width >= 76 ? [""] : []),
    ...metadata,
    "",
  ];
}

function keyboardGuide({ bindings = defaultBindings }: DashboardOptions) {
  const primary = (action: ShortcutAction) =>
    keyLabel(bindings.byAction[action][0]);
  function promptHint(action: "togglePrompt" | "nextPrompt", verb: string) {
    if (bindings.byAction[action].length) return `${primary(action)} ${verb}`;
    return action === "nextPrompt" ? "focus (unbound)" : `${verb} (unbound)`;
  }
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
  ];
  const clearHint = `${primary("clearFilters")} clear`;
  function footer(
    width: number,
    view: "overview" | "details",
    filtered: boolean,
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
    if (view === "overview") {
      offer(tools, helpHint, true);
      offer(navigation, detailsHint);
      offer(filters, searchHint);
      if (filtered) offer(filters, clearHint);
      offer(navigation, `${movement} move`, true);
    } else {
      navigation.push(
        clip(back, width - (tools.length ? widthOf(settingsLabel) + 2 : 0)),
      );
      offer(filters, modeHint);
      offer(navigation, `${movement} scroll`);
      offer(tools, helpHint, true);
    }
    offer(tools, quitHint, true);
    if (view === "overview")
      for (const hint of filterHints) offer(filters, hint);
    const right = tools.join("  ");
    const hint = left() || (right ? "" : clip(helpHint, width));
    return {
      line: footerLine(pad(hint, width - widthOf(right)) + right, width),
      settingsColumn: tools.includes(settingsLabel)
        ? width - widthOf(settingsLabel) + 1
        : undefined,
      backWidth: view === "overview" ? 0 : widthOf(navigation[0]),
    };
  }
  return { primary, promptHint, footer };
}

const settingsLabel = "F2 settings";

export function createDashboard(options: DashboardOptions = {}) {
  let guide = keyboardGuide(options);
  let settingsFooter: { row: number; column: number } | undefined;

  function configure(next: DashboardOptions) {
    options = next;
    guide = keyboardGuide(next);
    cached = undefined;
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
  let firstSessionColumn = 1;
  let lastSessionColumn = 0;
  let backRow = 0;
  let backWidth = 0;
  let detailSessionId: string | undefined;
  const expanded = new Set<number>();
  let visibleFolds: PromptFold[] = [];
  let focusedTurn: number | undefined;
  let metadataRows = 0;
  const markerHits = new Map<
    number,
    { fold: PromptFold; first: number; last: number }
  >();
  let cached:
    | {
        view?: Transcript;
        width: number;
        colors: boolean;
        mode: TranscriptMode;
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
    focusedTurn = undefined;
    cached = undefined;
  }

  function inspectedLayout(
    sessionId: string,
    width: number,
    transcript?: Transcript,
  ) {
    if (detailSessionId !== sessionId) resetDetailSession(sessionId);
    const view = transcript?.sessionId === sessionId ? transcript : undefined;
    const colors = process.env.NO_COLOR === undefined;
    if (view?.kind === "ready" && cached?.view !== view) {
      // The turns stream numbers its snapshot consecutively from one.
      for (const number of expanded)
        if (number > view.turns.length) expanded.delete(number);
    }
    if (
      cached?.width !== width ||
      cached.view !== view ||
      cached.mode !== mode ||
      cached.colors !== colors
    ) {
      cached = {
        width,
        mode,
        colors,
        view,
        layout: transcriptLayout(
          view,
          width,
          colors,
          mode,
          expanded,
          guide.promptHint,
        ),
      };
    }
    return cached.layout;
  }

  function togglePrompt(fold: PromptFold) {
    if (expanded.delete(fold.turn)) {
      // When folding from deep in a prompt, keep its preview in sight.
      if (scroll > metadataRows + fold.start + promptPreviewRows)
        scroll = metadataRows + fold.start;
    } else expanded.add(fold.turn);
    focusedTurn = fold.turn;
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
        (!needle ||
          [s.id, s.acpSessionId, s.requestId, s.dispatcher, s.target].some(
            (v) =>
              v !== undefined &&
              clean(v).normalize("NFC").toLowerCase().includes(needle),
          )),
    );
    const firstFinished = visible.findIndex((s) => s.status !== "running");
    const split = firstFinished < 0 ? visible.length : firstFinished;
    activeSessions = visible.slice(0, split);
    finishedSessions = visible.slice(split);
    const totals = { completed: 0, failed: 0, interrupted: 0 };
    for (const { status } of finishedSessions) {
      if (status !== "running") totals[status]++;
    }
    finishedBreakdown = Object.entries(totals)
      .filter(([, count]) => count > 0)
      .map(([status, count]) => `${count} ${status}`)
      .join(" · ");
    const found = visible.findIndex((s) => s.id === selectedId);
    select(found < 0 ? index : found);
    if (!visible.length) {
      details = false;
      resetDetailSession();
    }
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
    if (details) {
      if (key === "p" || key === "tab") {
        if (detailSessionId !== selectedId || !visibleFolds.length) return;
        const index = visibleFolds.findIndex(
          (fold) => fold.turn === focusedTurn,
        );
        if (key === "tab")
          focusedTurn = visibleFolds[(index + 1) % visibleFolds.length].turn;
        else if (index >= 0) togglePrompt(visibleFolds[index]);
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
      query = "";
      refresh();
    } else if (["f", "h", "d"].includes(key)) {
      if (key === "f") statusIndex = (statusIndex + 1) % statusFilters.length;
      if (key === "h") harness = cycle("target", harness);
      if (key === "d") dispatcher = cycle("dispatcher", dispatcher);
      refresh();
    } else if (key === "right" && !details && visible.length) details = true;
    else if (key === "enter" && visible.length) details = !details;
    else return;
    scroll = 0;
    if (!details && detailSessionId !== undefined) resetDetailSession();
  }

  function mouse(event: MonitorMouseEvent) {
    if (help) {
      if (options.mouseEnabled !== false && help.mouse(event)) help = undefined;
      return;
    }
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
    if (details) {
      const hit = markerHits.get(event.y);
      if (
        options.mouseEnabled !== false &&
        detailSessionId === selectedId &&
        hit &&
        event.x >= hit.first &&
        event.x <= hit.last
      )
        togglePrompt(hit.fold);
      else if (event.y === backRow && event.x >= 1 && event.x <= backWidth)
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
    showHelp = true,
  ) {
    if (sessions !== previousSnapshot) {
      previousSnapshot = sessions;
      ordered = [...sessions].sort(sessionOrder);
      refresh();
    }
    const { primary } = guide;
    sessionRows.clear();
    markerHits.clear();
    visibleFolds = [];
    activeRows = 0;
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
    const sourceLabel = clean(source);
    const sourceBelow =
      framed && widthOf(`╭─ TAUBE MONITOR ─ ${sourceLabel} ─╮`) > width;
    if (height >= 5)
      lines.push(rule("TAUBE MONITOR", sourceBelow ? "" : sourceLabel, width));
    if (sourceBelow) lines.push(row(clip(sourceLabel, inside)));
    const selected = visible[index];
    const inspecting = details && selected !== undefined;
    const detailHeader = lines.length;
    const entries: [string, string][] = [];
    if (statusIndex) entries.push(["Status", statusFilters[statusIndex]]);
    if (harness !== undefined) entries.push(["Harness", harness]);
    if (dispatcher !== undefined) entries.push(["Dispatcher", dispatcher]);
    if (query && !beforeSearch) entries.push(["Search", query]);
    if (inspecting && height >= 3)
      lines.push(
        width >= widthOf(`Session details · ${mode}`)
          ? rule("Session details", mode, width, framed)
          : clip(mode, width),
      );
    const footer = height >= 3 || (beforeSearch !== undefined && height >= 2);
    const filtered = Boolean(entries.length || query || beforeSearch);
    const feedback =
      filtered && !inspecting
        ? `${visible.length}/${sessions.length} visible`
        : "";
    const room = height - lines.length - Number(footer) - Number(framed);
    const filterRoom = room - (inspecting ? 1 : 4);
    if (filterRoom > 0)
      lines.push(
        ...filterLines(entries, inside, feedback).slice(0, filterRoom).map(row),
      );
    const remaining = height - lines.length - Number(footer) - Number(framed);
    const spaced = !inspecting && height >= 14 && remaining >= 10;
    const topSpace = spaced && !sourceBelow;
    if (topSpace) lines.push(row(""));
    const capacity = remaining - Number(topSpace) - Number(spaced);
    if (inspecting) {
      detailPageSize = Math.max(1, capacity);
      const layout = inspectedLayout(selected.id, inside, transcript);
      const metadata = detailMetadata(selected, inside, now);
      metadataRows = metadata.length;
      const content = metadata.concat(layout.rows);
      scroll = Math.min(scroll, Math.max(0, content.length - capacity));
      const window = content.slice(scroll, scroll + capacity);
      const top = scroll - metadataRows;
      visibleFolds = layout.folds.filter(
        (fold) => fold.start < top + capacity && fold.end > top,
      );
      const focusedFold =
        visibleFolds.find((fold) => fold.turn === focusedTurn) ??
        visibleFolds[0];
      focusedTurn = focusedFold?.turn;
      for (const fold of visibleFolds) {
        const focused = fold.turn === focusedTurn;
        const label = focused ? fold.focusedLabel : fold.idleLabel;
        for (const [i, text] of label.entries()) {
          const offset = fold.marker + i - top;
          if (offset < 0 || offset >= capacity) continue;
          window[offset] = paint(text, focused ? "focus" : "shortcut");
          markerHits.set(lines.length + offset + 1, {
            fold,
            first: inset + 1,
            last: inset + widthOf(text),
          });
        }
      }
      if (focusedFold && height >= 3) {
        const verb = expanded.has(focusedFold.turn) ? "collapse" : "expand";
        const target = `#${focusedFold.turn} · ${guide.promptHint("togglePrompt", verb)}`;
        const next =
          visibleFolds.length > 1
            ? ` · ${guide.promptHint("nextPrompt", "next")}`
            : "";
        const badge = target + next;
        const header =
          widthOf(`Session details · ${badge} · ${mode}`) <= width
            ? rule("Session details", `${badge} · ${mode}`, width, framed)
            : rule(badge, mode, width, framed);
        lines[detailHeader] = header;
        const plain = Bun.stripANSI(header);
        const offset = plain.indexOf(target);
        if (offset >= 0) {
          const first = widthOf(plain.slice(0, offset)) + 1;
          markerHits.set(detailHeader + 1, {
            fold: focusedFold,
            first,
            last: first + widthOf(target) - 1,
          });
        }
      }
      lines.push(...window.map(row));
    } else {
      firstSessionColumn = inset + 1;
      lastSessionColumn = firstSessionColumn + inside - 1;
      const layout: SessionLayout = {
        markSession: (rowOffset, session) =>
          sessionRows.set(lines.length + rowOffset + 1, session.id),
        width: inside,
        ...sessionColumns(inside, now, options.columns),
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
    while (lines.length < height - Number(footer) - Number(framed))
      lines.push(row(""));
    if (framed) lines.push(bottom());
    if (beforeSearch)
      lines.push(paint(searchPrompt(query, width, primary("search")), "title"));
    else if (footer) {
      const bar = guide.footer(
        width,
        inspecting ? "details" : "overview",
        filtered,
      );
      if (bar.backWidth) backRow = lines.length + 1;
      backWidth = bar.backWidth;
      if (bar.settingsColumn !== undefined) {
        settingsFooter = { row: lines.length + 1, column: bar.settingsColumn };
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
    inspectedSessionId,
  };
}
