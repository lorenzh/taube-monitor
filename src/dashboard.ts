import { posix, win32 } from "node:path";
import type {
  ContextWindow,
  Group,
  SessionRecord,
  WorktreeChanges as WireWorktreeChanges,
  Worktree,
} from "@losoft/taube/contract";
import { permissionDialog } from "./dialog.ts";
import { isKnownStatus, type Session, statuses } from "./events.ts";
import { createGroupPage } from "./group-page.ts";
import { type HostView, overviewLines } from "./hosts.ts";
import { interruptMark, interruptSummary } from "./interrupt-display.ts";
import { formatJson, formatJsonFences } from "./json-presentation.ts";
import {
  createKeyboardHelp,
  dialogScrollKeys,
  keyLabel,
} from "./keyboard-help.ts";
import {
  type ColumnName,
  columnNames,
  type DashboardOptions,
  defaultBindings,
  type ShortcutAction,
} from "./monitor-config.ts";
import type { MonitorMouseEvent } from "./monitor-input.ts";
import {
  asciiLocale,
  cleanTranscript,
  type DetailField,
  duration,
  elapsed,
  isFinished,
  queuedCell,
  runStart,
  transcriptText,
  worktreeLabel,
  worktreeLocation,
  worktreeMark,
  worktreeName,
  worktreeRows,
} from "./session-presentation.ts";
import { replyAvailability } from "./session-reply.ts";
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
  terminalFrame,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";
import {
  type Permission,
  type TimelineItem,
  timelineLayout,
} from "./timeline.ts";
import {
  createTimestampDisplay,
  localCalendarDay,
  type TimestampDisplay,
} from "./timestamp-display.ts";
import { groupConversations, type Transcript } from "./turns.ts";

// The open reply input of the details view. It replaces the facts footer.
export type ReplyPanel = {
  rows: (width: number) => string[];
  hints: string;
};

export {
  changesText,
  queuedCell,
  queuedMark,
  transcriptText,
  worktreeLabel,
  worktreeLocation,
  worktreeRows,
} from "./session-presentation.ts";

export type WorktreeChanges = WireWorktreeChanges;

export type GroupMembership = Group;

export type MonitorSession = Session & {
  // Live watches use (host, rawId) as id; CLI commands and details use rawId.
  rawId?: string;
  acpSessionId?: string;
  resumedFromSessionId?: string;
  conversationRunIds?: string[];
  currentPathIds?: string[];
  requestId?: string;
  // Worktree root and cwd recorded when Taube was invoked.
  dispatcherProject?: string;
  dispatcherCwd?: string;
  dispatcher?: string;
  host?: string;
  group?: GroupMembership;
  caller?:
    | { host: string; conversationId: string; source?: string }
    | { host?: undefined; conversationId?: undefined; source: "unknown" };
  cwd?: string;
  worktree?: Worktree;
  sessionMode?: SessionRecord["sessionMode"];
  // The effective Taube permission mode of this run, such as caller or deny.
  permissionMode?: string;
  // Taube marks a live caller-mode run while a permission request waits.
  permissionPending?: SessionRecord["permissionPending"];
  // Turns of this run that an interrupt cancelled. Absent when none.
  interrupted?: { outcome?: string }[];
  contextWindow?: ContextWindow;
  startedAt?: string;
  queuedAt?: string;
  runStartedAt?: string | null;
  timing?: { slotWaitMs?: number };
  queue?: { position: number };
  finishedAt?: string;
  exitCode?: number;
  model?: string;
  confirmedModel?: string;
  confirmedAt?: string;
  effort?: string;
  requestedModel?: string;
  requestedEffort?: string;
};

export type GroupEntry = {
  key: string;
  name: string;
  size: number;
  members: MonitorSession[];
  summary: MonitorSession;
};

type ListEntry =
  | { kind: "session"; session: MonitorSession }
  | { kind: "group"; group: GroupEntry };

type ListRow = {
  kind: "session" | "member" | "group";
  key: string;
  session: MonitorSession;
  group?: GroupEntry;
  open?: boolean;
};

const viewFilters = ["all", "groups", "single"] as const;
const viewLabels = {
  all: "all",
  groups: "groups only",
  single: "single sessions",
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

function finishTime(session: MonitorSession) {
  const stamp = Date.parse(session.finishedAt ?? "");
  return Number.isFinite(stamp) ? stamp : -Infinity;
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

// Taube names a group within its dispatcher, so the host and dispatcher join the key.
function groupKey({ group, host, dispatcher }: MonitorSession) {
  if (group)
    return `group:${JSON.stringify([host ?? "local", dispatcher ?? "", group.id])}`;
}

function stampOf(value: string | undefined, fallback: number) {
  const stamp = Date.parse(value ?? "");
  return Number.isFinite(stamp) ? stamp : fallback;
}

function memberOrder(a: MonitorSession, b: MonitorSession) {
  const index = (a.group?.index ?? 0) - (b.group?.index ?? 0);
  if (index) return index;
  const start = stampOf(runStart(a), 0) - stampOf(runStart(b), 0);
  if (start) return start;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function groupStatus(members: readonly MonitorSession[]) {
  const states = members.map(({ status }) => status);
  if (states.includes("running")) return "running";
  if (states.includes("queued")) return "queued";
  const pending = states.find((status) => !isFinished(status));
  if (pending) return pending;
  if (states.includes("completed")) return "completed";
  return states.includes("failed") ? "failed" : "interrupted";
}

function boundary(
  values: readonly (string | undefined)[],
  pick: (a: number, b: number) => boolean,
) {
  let found: string | undefined;
  for (const value of values) {
    if (!Number.isFinite(Date.parse(value ?? ""))) continue;
    if (found === undefined || pick(Date.parse(value ?? ""), Date.parse(found)))
      found = value;
  }
  return found;
}

function shared(values: readonly (string | undefined)[]) {
  const [first] = values;
  return values.every((value) => value === first) ? first : undefined;
}

// Members of a worktree dispatch each run in their own checkout. The group
// row then shows the project directory that all members share.
function groupDirectory(members: readonly MonitorSession[]) {
  return (
    shared(members.map(({ cwd }) => cwd)) ??
    shared(members.map((run) => run.dispatcherProject ?? run.dispatcherCwd))
  );
}

// A group row reuses the session columns through a summary of its members.
function groupSummary(
  key: string,
  members: readonly MonitorSession[],
  size: number,
): MonitorSession {
  const [first] = members;
  const status = groupStatus(members);
  return {
    id: key,
    target: `${size} ${size === 1 ? "agent" : "agents"}`,
    status,
    host: first.host,
    dispatcher: first.dispatcher,
    caller: first.caller,
    dispatcherProject: first.dispatcherProject,
    dispatcherCwd: first.dispatcherCwd,
    cwd: groupDirectory(members),
    requestId: first.group?.id,
    startedAt: boundary(members.map(runStart), (a, b) => a < b),
    // Only members that wait now place the group in the queue.
    queuedAt: boundary(
      members.flatMap((run) => (run.status === "queued" ? [run.queuedAt] : [])),
      (a, b) => a < b,
    ),
    finishedAt: isFinished(status)
      ? boundary(
          members.map(({ finishedAt }) => finishedAt),
          (a, b) => a > b,
        )
      : undefined,
    permissionPending: members.some((run) => run.permissionPending)
      ? true
      : undefined,
  };
}

function runIds(run: MonitorSession) {
  return run.conversationRunIds ?? [run.id];
}

// Among competing continuations, an active run outranks an admitted one,
// which outranks an attempt that never got an ACP ID. The newer run wins a tie.
function runRank(run: MonitorSession) {
  if (!isFinished(run.status)) return 2;
  return run.acpSessionId ? 1 : 0;
}

function runTime(run: MonitorSession) {
  return stampOf(runStart(run) ?? run.queuedAt, -Infinity);
}

function preferred(a: MonitorSession, b: MonitorSession) {
  const rank = runRank(b) - runRank(a);
  if (rank) return rank > 0 ? b : a;
  return runTime(a) > runTime(b) ? a : b;
}

type ResumeTree = Map<MonitorSession, MonitorSession[]>;

// Link each run to the member run it resumes. Runs without a parent in the
// group are the sources of members.
function resumeTree(runs: readonly MonitorSession[]) {
  const owners = new Map<string, MonitorSession>();
  for (const run of runs) for (const id of runIds(run)) owners.set(id, run);
  const continuations: ResumeTree = new Map();
  const sources: MonitorSession[] = [];
  for (const run of runs) {
    const parent = owners.get(run.resumedFromSessionId ?? "");
    if (!parent || parent === run) sources.push(run);
    else continuations.set(parent, [...(continuations.get(parent) ?? []), run]);
  }
  return { sources, continuations };
}

// All runs of a member, in run order along each branch.
function treeRunIds(source: MonitorSession, continuations: ResumeTree) {
  const ids: string[] = [];
  const seen = new Set<MonitorSession>();
  const pending = [source];
  for (let run = pending.pop(); run; run = pending.pop()) {
    if (seen.has(run)) continue;
    seen.add(run);
    ids.push(...runIds(run).filter((id) => !ids.includes(id)));
    const next = [...(continuations.get(run) ?? [])];
    pending.push(...next.sort((a, b) => runTime(b) - runTime(a)));
  }
  return ids;
}

// Follow a single continuation whatever its status. Among several, take the
// preferred one and keep following it. The member shows the run reached last.
function currentPath(source: MonitorSession, continuations: ResumeTree) {
  const path = [source];
  for (;;) {
    const current = path[path.length - 1];
    const next = (continuations.get(current) ?? []).filter(
      (run) => !path.includes(run),
    );
    if (!next.length) return path;
    path.push(next.reduce(preferred));
  }
}

// Conversation grouping links runs by ACP ID, but a resume waiting in the
// queue has none yet. Members therefore follow resumedFromSessionId.
function collapseResumes(runs: readonly MonitorSession[]) {
  const { sources, continuations } = resumeTree(runs);
  return sources.map((source) => {
    if (!continuations.has(source)) return source;
    const path = currentPath(source, continuations);
    const current = path[path.length - 1];
    return {
      ...current,
      // A run without an alias keeps the nearest alias along its path.
      requestId: path.findLast((run) => run.requestId)?.requestId,
      currentPathIds: path.map((run) => run.id),
      conversationRunIds: treeRunIds(source, continuations),
    };
  });
}

function groupEntry(key: string, found: MonitorSession[]): GroupEntry {
  const members = collapseResumes(found).sort(memberOrder);
  const size = Math.max(members[0].group?.size ?? 0, members.length);
  return {
    key,
    name: members[0].group?.id ?? "",
    size,
    members,
    summary: groupSummary(key, members, size),
  };
}

function entrySession(entry: ListEntry) {
  return entry.kind === "group" ? entry.group.summary : entry.session;
}

// Members of one group dispatch become one entry. Older records stay single.
// Group members build their resume tree from the raw runs. Single sessions
// collapse conversations as before.
export function listEntries(sessions: readonly MonitorSession[]) {
  const singles: MonitorSession[] = [];
  const groups = new Map<string, MonitorSession[]>();
  for (const session of sessions) {
    const key = groupKey(session);
    const members = key === undefined ? undefined : groups.get(key);
    if (key === undefined) singles.push(session);
    else if (members) members.push(session);
    else groups.set(key, [session]);
  }
  const entries: ListEntry[] = groupConversations(singles).map((session) => ({
    kind: "session",
    session,
  }));
  for (const [key, members] of groups)
    entries.push({ kind: "group", group: groupEntry(key, members) });
  return entries.sort((a, b) => sessionOrder(entrySession(a), entrySession(b)));
}

function groupProgress({ members, size }: GroupEntry) {
  const count = (status: string) =>
    members.filter((member) => member.status === status).length;
  const parts = [`${count("completed")}/${size} done`];
  for (const status of ["failed", "interrupted"]) {
    const total = count(status);
    if (total) parts.push(`${total} ${status}`);
  }
  return parts.join(" · ");
}

function progressText(session: MonitorSession, row?: ListRow) {
  if (row?.kind === "group" && row.group) return groupProgress(row.group);
  if (row?.kind !== "member") return "—";
  const model = session.model ?? session.requestedModel;
  const effort = session.effort ?? session.requestedEffort;
  return clean([model, effort].filter(Boolean).join(" · ")) || "—";
}

function groupMarks() {
  return asciiLocale()
    ? { group: "||", open: "v", folded: ">" }
    : { group: "∥", open: "▾", folded: "▸" };
}

function nameText(
  session: MonitorSession,
  row: ListRow | undefined,
  cells: number,
  withAlias: boolean,
) {
  if (row?.kind === "group") {
    const marks = groupMarks();
    const fold = row.open ? marks.open : marks.folded;
    return `${fold} ${marks.group} ${clean(row.group?.name ?? "")}`;
  }
  if (row?.kind === "member")
    return `    ${clean(session.group?.label ?? session.rawId ?? session.id)}`;
  const id = clean(session.acpSessionId ?? "—");
  const alias = withAlias && clean(session.requestId ?? "");
  const available = cells - 2; // Single-row indentation.
  if (!alias || available < 4) return `  ${clipMiddle(id, available)}`;
  // Leave room for both ends of a long ID when the alias also needs clipping.
  const idWidth = Math.max(
    Math.min(3, available - 3),
    available - 2 - widthOf(alias),
  );
  const shortId = clipMiddle(id, idWidth);
  return `  ${shortId}  ${clipMiddle(alias, available - 2 - widthOf(shortId))}`;
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

type Column = {
  title: string;
  width: number;
  value: (session: MonitorSession, row?: ListRow) => string;
  fit?: (text: string, width: number) => string;
  name: ColumnName;
};

function clipPath(value: string, width: number) {
  return widthOf(value) <= width ? value : `…${tail(value, width - 1)}`;
}

// Keep the mark and the end of the name, which tells sibling worktrees apart.
function worktreeCell(label: string, cells: number) {
  const mark = `${worktreeMark()} `;
  if (widthOf(label) <= cells || cells <= widthOf(mark) + 1)
    return clip(label, cells);
  return mark + clipPath(label.slice(mark.length), cells - widthOf(mark));
}

// Member worktrees of one group share a prefix, so their cells keep the end.
// Single sessions clip as before.
function directoryText(session: MonitorSession, cells: number, row?: ListRow) {
  const label = worktreeLabel(session);
  if (label === undefined)
    return clipPath(clean(session.cwd ?? "") || "—", cells);
  return row?.kind === "member"
    ? worktreeCell(label, cells)
    : clip(label, cells);
}

function matchesSearch(session: MonitorSession, needle: string) {
  if (!needle) return true;
  const tree = session.worktree;
  return [
    session.rawId ?? session.id,
    ...(session.conversationRunIds ?? []),
    session.acpSessionId,
    session.requestId,
    session.dispatcher,
    session.target,
    callerName(session),
    session.group?.id,
    session.group?.label,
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
  host: 7,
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
  progress: 8,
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

function nameWidth(width: number) {
  if (width >= 116) return 23;
  if (width >= 96) return 22;
  return width >= 50 ? 16 : 12;
}

// Fits "example-live · medium" at the mockup width of 124 columns.
function progressWidth(width: number) {
  if (width >= 116) return 21;
  return width >= 100 ? 19 : 12;
}

// Groups follow the group mockup: member labels, progress, dispatcher and worktree.
function groupedPriority(width: number): ColumnSize[] {
  return [
    ["session", nameWidth(width)],
    ["status", width >= 100 ? 13 : width >= 76 ? 11 : 4],
    ["harness", 8],
    ["progress", progressWidth(width)],
    ["duration", 8],
    ["started", width >= 88 ? 7 : 5],
    ["directory", width >= 116 ? 13 : 12],
    ["dispatcher", 10],
  ];
}

type ListFeatures = { hosts?: boolean; worktrees: boolean; groups: boolean };

function automaticPriority(width: number, features: ListFeatures) {
  const sizes = features.groups
    ? groupedPriority(width)
    : defaultPriority(width, features.worktrees);
  if (features.hosts) sizes.splice(1, 0, ["host", 7]);
  return sizes;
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
  progress: 2,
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
  features: ListFeatures,
) {
  const priority = names
    ? names.map((name): ColumnSize => [name, minimumWidths[name]])
    : automaticPriority(width, features);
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
  features: ListFeatures,
) {
  const gap = width >= 100 ? 2 : 1;
  const sizes = columnSizes(width, names, gap, timestamps, showDates, features);
  const context: ColumnContext = {
    now,
    timestamps,
    today,
    grouped: features.groups,
    withAlias: !sizes.some(([name]) => name === "alias"),
  };
  return {
    focusColumn: sizes.find(([name]) => name === "session")?.[0] ?? sizes[0][0],
    columns: sizes.map(([name, cells]) => sessionColumn(name, cells, context)),
    gap: " ".repeat(gap),
  };
}

function sessionTitle(cells: number) {
  if (cells >= 11) return "ACP session";
  return cells >= 6 ? "ACP ID" : "ACP";
}

type ColumnContext = {
  now: number;
  timestamps: TimestampDisplay;
  today: number;
  grouped: boolean;
  withAlias: boolean;
};

function nameColumn(cells: number, { grouped, withAlias }: ColumnContext) {
  const column = { width: cells, name: "session" as const };
  if (!grouped)
    return {
      ...column,
      title: sessionTitle(cells),
      value: (s: MonitorSession) => clean(s.acpSessionId ?? "—"),
      fit: clipMiddle,
    };
  return {
    ...column,
    title: cells >= 13 ? "Name / member" : "Name",
    value: (s: MonitorSession, row?: ListRow) =>
      nameText(s, row, cells, withAlias),
  };
}

function sessionColumn(
  name: ColumnName,
  cells: number,
  context: ColumnContext,
): Column {
  const { now, timestamps, today } = context;
  const column = { width: cells, name };
  const time = (stamp?: string) => {
    const full = timestamps.display(stamp, today);
    return widthOf(full) <= cells ? full : timestamps.display(stamp);
  };
  switch (name) {
    case "host":
      return {
        ...column,
        title: "Host",
        value: (s) => clean(s.host ?? "local"),
      };
    case "started":
      return {
        ...column,
        title: cells >= 7 ? "Started" : "Start",
        value: (s) =>
          s.status === "queued" || s.runStartedAt === null
            ? ""
            : time(runStart(s)),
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
      return nameColumn(cells, context);
    case "progress":
      return { ...column, title: "Progress", value: progressText };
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
        // Members share the dispatcher shown on their group row.
        value: (s, row) =>
          row?.kind === "member" ? "" : clean(s.dispatcher ?? "—"),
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
        value: (s) => statusCellLabel(s, cells),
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
        value: (s, row) => directoryText(s, cells, row),
      };
  }
}

export function permissionMark() {
  return asciiLocale() ? "!perm" : "⚑";
}

// A wide status cell also carries the status symbol before its text.
const markedWidth = 13;

// Keep the interrupt count visible in every cell width. A narrow cell trades
// the status word for its symbol, so the column never grows.
function statusCellLabel(session: MonitorSession, width: number) {
  const mark = interruptMark(session);
  if (!mark) return statusLabel(session, width);
  const room = width >= markedWidth ? width - 2 : width;
  for (const cells of [width, Math.min(width, 10)]) {
    const label = `${statusLabel(session, cells)} ${mark}`;
    if (widthOf(label) <= room) return label;
  }
  if (session.permissionPending) return `${permissionMark()}${mark}`;
  const symbol = isKnownStatus(session.status)
    ? statusMarks[session.status]
    : "?";
  return `${symbol}${mark}`;
}

function statusLabel(session: MonitorSession, width: number) {
  const { status } = session;
  if (status === "queued") return queuedCell(session, width);
  const short = width < 11 && isKnownStatus(status);
  const label = short ? shortStatus[status] : clean(status);
  // A permission request waits. The monitor shows it but does not answer.
  if (!session.permissionPending) return label;
  return `${permissionMark()}${short ? "" : " "}${label}`;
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

// The interrupt marker keeps its own tone beside the status.
function statusCell(
  session: MonitorSession,
  text: string,
  width: number,
  focused: boolean,
) {
  const marked = width >= markedWidth;
  const mark = interruptMark(session);
  if (focused || !mark || !text.endsWith(mark))
    return statusText(session.status, text, marked, focused);
  const label = text.slice(0, -mark.length);
  return statusText(session.status, label, marked) + paint(mark, "redirected");
}

function groupName(text: string) {
  const mark = groupMarks().group;
  return text.replace(` ${mark} `, ` ${paint(mark, "accent")} `);
}

function sessionRow(layout: SessionLayout, row?: ListRow, selected = false) {
  const cells = layout.columns.map(
    ({ name, title, width, value, fit = clip }) => {
      if (!row)
        return pad(paint(clip(title.toUpperCase(), width), "label"), width);
      const { session } = row;
      const text = fit(value(session, row), width);
      // When the user hides the session column, the first value still carries focus.
      const focused = selected && name === layout.focusColumn;
      if (name === "status")
        return pad(statusCell(session, text, width, focused), width);
      if (focused) return pad(paint(text, "focus"), width);
      if (name === "project" || name === "harness")
        return pad(paint(text, name), width);
      if (name === "session" && row.kind === "group")
        return pad(groupName(text), width);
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
  markSession: (row: number, entry: ListRow) => void;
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
  row: ListRow,
  selected: boolean,
) {
  const { columns, width } = layout;
  if (width > 2) return sessionRow(layout, row, selected);
  const value = columns[0].value(row.session, row);
  return selected ? `›${clip(value, width - 1)}` : clip(value, width);
}

// A folded group counts as one entry. Scrolling shows the range of rows.
function sectionCount(
  first: number,
  slots: number,
  count: number,
  entries: number,
) {
  return count > slots
    ? `${first + 1}–${first + slots} of ${count}`
    : String(entries);
}

// Each section owns its scroll offset. Keep the viewport still until focus crosses an edge.
function createSection(title: string, empty: string) {
  let first = 0;
  return function draw(
    sessions: ListRow[],
    focus: number,
    height: number,
    layout: SessionLayout,
    breakdown = "",
    entries = sessions.length,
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
      const badge = sectionCount(first, slots, sessions.length, entries);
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
  const timeline = (ready: Extract<Transcript, { kind: "ready" }>) =>
    timelineLayout(
      ready,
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
  if (view?.kind === "ready") return timeline(view);
  const status = wrapLine(transcriptStatus[view?.kind ?? "loading"], width);
  if (!view?.messages?.length)
    return { rows: status, items: [] as TimelineItem[], ticking: false };
  // Sent replies stay visible while the turns cannot be read.
  const local = timeline({
    kind: "ready",
    sessionId: view.sessionId,
    turns: [],
    runs: [],
    messages: view.messages,
  });
  const offset = status.length + 1;
  return {
    rows: [...status, "", ...local.rows],
    items: local.items.map((item) => ({
      ...item,
      start: item.start + offset,
      end: item.end + offset,
    })),
    ticking: false,
  };
}

const transcriptStatus = {
  loading: "Loading turns…",
  unavailable: "Turn history unavailable for this older session.",
  unsupported: "Installed Taube does not support sessions turns.",
  incompatible:
    "Incompatible Taube CLI. Reading this journal requires Taube 0.5.0 or later.",
  error: "Unable to read session turns.",
};

function contextValues(context: NonNullable<MonitorSession["contextWindow"]>) {
  const fraction = context.used / context.size;
  const percent = `${Math.round(fraction * 100)}%`;
  const count = `${context.used.toLocaleString("en-US")} / ${context.size.toLocaleString("en-US")}`;
  const tone =
    fraction >= 0.95 ? "failed" : fraction >= 0.8 ? "interrupted" : "accent";
  function gauge(cells: number) {
    const filled = Math.round(Math.min(1, fraction) * cells);
    return (
      paint("━".repeat(filled), tone) +
      paint("┄".repeat(cells - filled), "edge")
    );
  }
  return { percent, count, tone, gauge } as const;
}

function contextSummary(
  context: MonitorSession["contextWindow"],
  width: number,
) {
  if (!context) return wrapText("Context  —", width);
  const { percent, count, tone, gauge } = contextValues(context);
  const label = "Context  ";
  const tokens = `${count} tokens`;
  const available = width - widthOf(label + percent + tokens) - 4;
  if (available < 8) {
    return wrapText(`${label}${percent}  ${tokens}`, width).map((line) =>
      line.replace(percent, (value) => paint(value, tone)),
    );
  }
  return [
    `${label}${paint(percent, tone)}  ${gauge(Math.min(20, available))}  ${tokens}`,
  ];
}

function factsFooter(session: MonitorSession, width: number) {
  const stable = [
    paint(clean(session.target), "harness"),
    clean(session.model ?? "—"),
    clean(session.effort ?? "—"),
  ];
  const status = statusText(session.status, clean(session.status));
  const context = session.contextWindow && contextValues(session.contextWindow);
  const percent = context ? paint(context.percent, context.tone) : "—";
  const join = (fields: string[]) => fields.join(" │ ");
  const full = join([...stable, status, percent]);
  if (widthOf(full) <= width) {
    if (!context) return full;
    const bar = `${full}  ${context.gauge(6)}`;
    const counts = `${bar}  ${context.count}`;
    if (widthOf(counts) <= width) return counts;
    return widthOf(bar) <= width ? bar : full;
  }
  // Keep the percentage visible even when a model name exceeds the viewport.
  const values = stable.map((field) => Bun.stripANSI(field));
  const available = width - widthOf(join(["", "", "", percent]));
  if (available < values.length) return clip(Bun.stripANSI(percent), width);
  let remaining = available;
  const clipped = values.slice();
  const byWidth = values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => widthOf(a.value) - widthOf(b.value));
  for (const [i, { value, index }] of byWidth.entries()) {
    clipped[index] = clip(value, Math.floor(remaining / (values.length - i)));
    remaining -= widthOf(clipped[index]);
  }
  return join([paint(clipped[0], "harness"), ...clipped.slice(1), percent]);
}

// The open reply input with a divider slot first. A short view keeps the
// last rows: the end of the draft, any error and the input footer.
function replyRows(width: number, capacity: number, reply?: ReplyPanel) {
  if (!reply || capacity < 3) return;
  const rows = reply.rows(width);
  return ["", ...rows.slice(-Math.min(rows.length, capacity - 2))];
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
  const waitEnd =
    session.runStartedAt === null ? session.finishedAt : session.runStartedAt;
  const sinceQueued =
    waitEnd && session.queuedAt
      ? Date.parse(waitEnd) - Date.parse(session.queuedAt)
      : undefined;
  const waited =
    queued || session.timing?.slotWaitMs
      ? session.runStartedAt === null
        ? (sinceQueued ?? session.timing?.slotWaitMs)
        : (session.timing?.slotWaitMs ?? sinceQueued)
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
    [
      "Confirmed",
      session.confirmedModel !== session.model
        ? session.confirmedModel
        : undefined,
    ],
  ] as const;
  const time = (stamp?: string) =>
    stamp && timestamps.display(stamp, today, true);
  const status = [
    ["Status", session.status, statusTone(session.status)],
    ["Interrupts", interruptSummary(session), "redirected"],
    [
      "Duration",
      session.status === "queued"
        ? undefined
        : elapsed(session, now) || undefined,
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

function membershipText({ group }: MonitorSession) {
  return group && `${group.id} · member ${group.index} of ${group.size}`;
}

// A member's session block names its worktree path and branch next to the
// group. Worktree keeps the branch's start and the changes below.
function memberWorktreeRows(session: MonitorSession, width: number) {
  const location = worktreeLocation(session);
  if (!session.group || location === undefined) return [];
  return detailFields([["Worktree", location]], width);
}

// The section title of a member session is a breadcrumb to its group.
// Shorter forms follow, and each keeps the group.
function breadcrumbs(session: MonitorSession | undefined) {
  const group = session?.group;
  if (!group) return [];
  const id = clean(group.id);
  const label = clean(group.label);
  return [
    `Group ${id} › ${label} › Session details`,
    `Group ${id} › ${label}`,
    `${id} › ${label}`,
  ];
}

function ruleFits(title: string, badge: string, width: number) {
  return widthOf(`├─ ${title} ${badge ? ` ${badge} ─┤` : "┤"}`) <= width;
}

// The breadcrumb wins over the mode badge, and the full breadcrumb over a
// shorter one. "Session details" comes last, as for a session without group.
function detailHeading(
  titles: readonly string[],
  mode: string,
  width: number,
  framed: boolean,
) {
  for (const title of titles)
    for (const badge of [mode, ""])
      if (ruleFits(title, badge, width))
        return rule(title, badge, width, framed);
  if (width >= widthOf(`Session details · ${mode}`))
    return rule("Session details", mode, width, framed);
  if (titles.length && ruleFits("Session details", "", width))
    return rule("Session details", "", width, framed);
  return clip(mode, width);
}

type DetailHints = {
  expandable: boolean;
  // What ⇧←/⇧→ step through, if more than one exists.
  steps?: "session" | "member";
  worktree: boolean;
  // The group that ← returns to.
  backTo?: string;
  openGroup: boolean;
  reply: boolean;
  interrupt: boolean;
};

function detailMetadata(
  session: MonitorSession,
  width: number,
  now: number,
  timestamps: TimestampDisplay,
  today: number,
) {
  const identity = [
    ["ACP session", session.acpSessionId ?? "—", "title"],
    ["Taube ID", session.rawId ?? session.id],
    ["Host", session.host],
    ["Alias", session.requestId],
    ["Group", membershipText(session)],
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
    ...memberWorktreeRows(session, width),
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
    view?: string,
  ) {
    offer(tools, helpHint, true);
    offer(navigation, detailsHint);
    if (view !== undefined) {
      offer(navigation, `${primary("back")}/${primary("openDetails")} fold`);
      if (primary("viewFilter"))
        offer(navigation, `${primary("viewFilter")} view: ${view}`);
    }
    offer(filters, searchHint);
    if (filtered) offer(filters, clearHint);
    offer(navigation, `${movement} move`, true);
  }

  function sessionTools(
    filters: string[],
    offer: OfferHint,
    worktree: boolean,
    openGroup: boolean,
  ) {
    offer(filters, modeHint);
    if (worktree && primary("copyPath"))
      offer(filters, `${primary("copyPath")} copy path`);
    if (openGroup && primary("openGroup"))
      offer(filters, `${primary("openGroup")} group`);
  }

  // "Interrupt and send" sits next to Reply.
  function inputHints(
    filters: string[],
    offer: OfferHint,
    reply: boolean,
    interrupt: boolean,
  ) {
    if (reply && primary("reply")) offer(filters, `${primary("reply")} reply`);
    if (interrupt && primary("interruptReply"))
      offer(filters, `${primary("interruptReply")} interrupt`);
  }

  function detailsHints(
    navigation: string[],
    filters: string[],
    tools: string[],
    offer: OfferHint,
    width: number,
    {
      expandable,
      steps,
      worktree,
      backTo,
      openGroup,
      reply,
      interrupt,
    }: DetailHints,
  ) {
    const back = `${primary("back")} back${backTo ? ` to ${backTo}` : ""}`;
    navigation.push(
      clip(back, width - (tools.length ? widthOf(tools.join("  ")) + 2 : 0)),
    );
    if (expandable)
      offer(
        navigation,
        `${bindings.byAction.toggleDetails.map(keyLabel).join("/")} toggle`,
      );
    if (steps)
      offer(
        navigation,
        `${primary("previousSession")}/${primary("nextSession")} ${steps}`,
      );
    offer(navigation, `${movement} ${expandable ? "item" : "scroll"}`);
    inputHints(filters, offer, reply, interrupt);
    sessionTools(filters, offer, worktree, openGroup);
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
    canStop: boolean,
    hints: DetailHints,
    listView?: string,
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
      overviewHints(navigation, filters, tools, offer, filtered, listView);
    else detailsHints(navigation, filters, tools, offer, width, hints);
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
  canInterrupt?: (session: MonitorSession | undefined) => boolean;
};

function rowFinished(row: ListRow) {
  return isFinished((row.group?.summary ?? row.session).status);
}

function statusBreakdown(rows: readonly ListRow[]) {
  const totals = { completed: 0, failed: 0, interrupted: 0 };
  for (const { kind, session } of rows) {
    const { status } = session;
    if (kind !== "member" && isFinished(status))
      totals[status as keyof typeof totals]++;
  }
  return Object.entries(totals)
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${count} ${status}`)
    .join(" · ");
}

function kindBreakdown(rows: readonly ListRow[]) {
  const groups = rows.filter(({ kind }) => kind === "group").length;
  const singles = rows.filter(({ kind }) => kind === "session").length;
  return [
    groups ? plural(groups, "group") : "",
    singles ? plural(singles, "session") : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function entryCount(rows: readonly ListRow[]) {
  return rows.filter(({ kind }) => kind !== "member").length;
}

function holds(group: GroupEntry, id: string | undefined) {
  return (
    id !== undefined &&
    group.members.some(
      (member) => member.id === id || member.conversationRunIds?.includes(id),
    )
  );
}

type ViewFilter = (typeof viewFilters)[number];

function viewAllows(view: ViewFilter, session: MonitorSession) {
  return (
    view === "all" || (view === "groups") === (session.group !== undefined)
  );
}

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
  let entries: ListEntry[] = [];
  let features: ListFeatures = { worktrees: false, groups: false };
  let rows: ListRow[] = [];
  let matched = 0;
  let dateColumns:
    | { sessions: ListRow[]; day: number; show: boolean }
    | undefined;
  let hosts: HostView[] = [];
  let overview = false;
  let hostScroll = 0;
  let host: string | undefined;
  let statusIndex = 0;
  let viewIndex = 0;
  // Fold choices by group key. Without a choice, active groups stay open.
  const folds = new Map<string, boolean>();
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
  let activeSessions: ListRow[] = [];
  let finishedSessions: ListRow[] = [];
  const drawActive = createSection("Active sessions", "No active sessions");
  const drawFinished = createSection(
    "Finished sessions",
    "No finished sessions",
  );
  let details = false;
  let mode: TranscriptMode = "Formatted";
  let help: ReturnType<typeof createKeyboardHelp> | undefined;
  // The permission request shown read-only over the details.
  let permission: Permission | undefined;
  // Its scroll offset and the page size of the last frame.
  let permissionScroll = 0;
  let permissionPage = 1;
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
  // Rows of the reply input in the last frame.
  let panelSize = 0;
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

  let groupPage: ReturnType<typeof createGroupPage> | undefined;
  // The member that list details show after ⇧←/⇧→. It may be hidden by a
  // list filter, so it can differ from the selected row.
  let steppedMember: string | undefined;
  function currentSession() {
    if (overview) return;
    if (groupPage) return details ? groupPage.session() : undefined;
    const stepped = details ? memberById(steppedMember) : undefined;
    if (stepped) return stepped;
    const row = rows[index];
    return row && row.kind !== "group" ? row.session : undefined;
  }

  function groupOf(session: MonitorSession | undefined) {
    if (!session?.group) return;
    for (const entry of entries)
      if (entry.kind === "group" && holds(entry.group, session.id))
        return entry.group;
  }

  function memberById(id: string | undefined) {
    if (id === undefined) return;
    for (const entry of entries)
      if (entry.kind === "group" && holds(entry.group, id))
        return entry.group.members.find(
          (member) =>
            member.id === id || member.conversationRunIds?.includes(id),
        );
  }

  function inspectedSessionId() {
    return details && !beforeSearch ? currentSession()?.id : undefined;
  }

  function resetDetailSession(sessionId?: string) {
    detailSessionId = sessionId;
    scroll = Number.MAX_SAFE_INTEGER;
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
    if (item.permission) {
      permission = item.permission;
      permissionScroll = 0;
      return;
    }
    if (!expanded.delete(item.key)) expanded.add(item.key);
    cached = undefined;
  }

  function select(next: number) {
    index = Math.max(0, Math.min(next, rows.length - 1));
    selectedId = rows[index]?.key;
  }

  function filtering() {
    return Boolean(
      statusIndex ||
        viewIndex ||
        query ||
        host !== undefined ||
        harness !== undefined ||
        dispatcher !== undefined ||
        caller !== undefined,
    );
  }

  function sessionFilter() {
    const needle = clean(query).normalize("NFC").toLowerCase();
    const status = statusFilters[statusIndex];
    return (s: MonitorSession) =>
      (status === "all" ||
        (status === "worktree"
          ? s.worktree !== undefined
          : s.status === status)) &&
      (host === undefined || (s.host ?? "local") === host) &&
      (harness === undefined || s.target === harness) &&
      (dispatcher === undefined || s.dispatcher === dispatcher) &&
      (caller === undefined || callerName(s) === caller) &&
      matchesSearch(s, needle);
  }

  // Running and queued groups start open, finished groups folded. While a
  // filter applies or a member is selected, the group stays open.
  function isOpen(group: GroupEntry) {
    return (
      folds.get(group.key) ??
      (filtering() ||
        !isFinished(group.summary.status) ||
        holds(group, selectedId))
    );
  }

  function entryRows(
    entry: ListEntry,
    matches: (session: MonitorSession) => boolean,
    view: ViewFilter,
  ): ListRow[] {
    if (entry.kind === "session")
      return view !== "groups" && matches(entry.session)
        ? [{ kind: "session", key: entry.session.id, session: entry.session }]
        : [];
    const { group } = entry;
    const members = view === "single" ? [] : group.members.filter(matches);
    if (!members.length) return [];
    const open = isOpen(group);
    const shown = open ? members : [];
    return [
      { kind: "group", key: group.key, session: group.summary, group, open },
      ...shown.map(
        (session): ListRow => ({
          kind: "member",
          key: session.id,
          session,
          group,
        }),
      ),
    ];
  }

  function rowIndex(key: string | undefined) {
    if (key === undefined) return -1;
    return rows.findIndex(
      (row) => row.key === key || row.session.conversationRunIds?.includes(key),
    );
  }

  function ownerKey(id: string | undefined) {
    for (const entry of entries)
      if (entry.kind === "group" && holds(entry.group, id))
        return entry.group.key;
  }

  function refresh() {
    const matches = sessionFilter();
    const view = viewFilters[viewIndex];
    rows = entries.flatMap((entry) => entryRows(entry, matches, view));
    matched = ordered.filter((s) => viewAllows(view, s) && matches(s)).length;
    const firstFinished = rows.findIndex(rowFinished);
    const split = firstFinished < 0 ? rows.length : firstFinished;
    activeSessions = rows.slice(0, split);
    finishedSessions = rows.slice(split);
    // A member hidden in a folded group passes the selection to its group.
    let found = rowIndex(selectedId);
    if (found < 0) found = rowIndex(ownerKey(selectedId));
    select(found < 0 ? index : found);
    // Details stay open while the inspected session is in the snapshot,
    // also a member that the list filter hides.
    if (details ? !currentSession() : !rows.length) {
      details = false;
      resetDetailSession();
    }
  }

  function setOpen(group: GroupEntry, open: boolean) {
    folds.set(group.key, open);
    refresh();
  }

  // → unfolds and ← folds a group row. ← on a member selects its group.
  function foldKey(key: string) {
    const row = rows[index];
    if (details || !row?.group) return false;
    if (row.kind === "member") {
      if (key !== "left") return false;
      select(rowIndex(row.group.key));
      return true;
    }
    return groupRowKey(row.group, !!row.open, key);
  }

  function groupRowKey(group: GroupEntry, open: boolean, key: string) {
    if (key === "enter" || (key === "right" && open))
      groupPage = createGroupPage(group);
    else if (key === "right") setOpen(group, true);
    if (key === "left" && open) setOpen(group, false);
    return key === "right" || key === "left" || key === "enter";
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
    else return false; // Let verticalKey scroll one line at the edge.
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
    else select(first ? 0 : rows.length - 1);
  }

  function jumpKey(key: string) {
    if (key === "home" || key === "end") {
      jumpToBoundary(key === "home");
      return true;
    }
    if (key === "previoussession" || key === "nextsession") {
      stepSession(key === "nextsession" ? 1 : -1);
      return true;
    }
    return false;
  }

  // Step through the filtered list, also while details stay open. Details
  // skip group rows because only sessions have details here. A member
  // session steps through all members of its group by group.index, also
  // those a list filter hides, and stops at the ends.
  function stepSession(step: number) {
    if (!details) return select(index + step);
    const current = currentSession();
    const group = groupOf(current);
    if (current && group) return stepMember(group, current, step);
    for (let next = index + step; next >= 0 && next < rows.length; next += step)
      if (rows[next].kind !== "group") return select(next);
  }

  function stepMember(
    group: GroupEntry,
    current: MonitorSession,
    step: number,
  ) {
    const next = group.members[group.members.indexOf(current) + step];
    if (!next) return;
    steppedMember = next.id;
    // The list keeps its filter. A visible member also becomes the selection.
    const found = rowIndex(next.id);
    if (found >= 0) select(found);
  }

  function detailKey(key: string) {
    if (!details) return false;
    switch (key) {
      case "enter":
      case "p":
        if (detailSessionId === currentSession()?.id)
          toggle(items.find((item) => item.key === focus));
        return true;
      case "m":
        mode = mode === "Formatted" ? "Plain" : "Formatted";
        return true;
      case "copyPath": {
        const path = currentSession()?.worktree?.path;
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
        host = undefined;
        harness = undefined;
        dispatcher = undefined;
        caller = undefined;
        query = "";
        viewIndex = 0;
        break;
      case "viewFilter":
        viewIndex = (viewIndex + 1) % viewFilters.length;
        break;
      case "f":
        statusIndex = (statusIndex + 1) % statusFilters.length;
        break;
      case "hostFilter": {
        const names = hosts.length
          ? hosts.map((h) => h.name)
          : [...new Set(ordered.map((s) => s.host ?? "local"))];
        host = names[names.indexOf(host ?? "") + 1];
        break;
      }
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
      currentSession()
    ) {
      details = true;
      steppedMember = undefined;
    } else if (details || !filterKey(key)) return;
    scroll = 0;
    if (!details && detailSessionId !== undefined) resetDetailSession();
  }

  // Help and the permission dialog take every key while they are open.
  function permissionKey(key: string) {
    if (["escape", "enter", "p", "left"].includes(key)) permission = undefined;
    const steps: Record<string, number> = {
      up: -1,
      down: 1,
      pageup: -permissionPage,
      pagedown: permissionPage,
      home: -Number.MAX_SAFE_INTEGER,
      end: Number.MAX_SAFE_INTEGER,
    };
    // The next frame clamps the offset to the description.
    if (Object.hasOwn(steps, key))
      permissionScroll = Math.max(0, permissionScroll + steps[key]);
  }

  // A click closes the permission dialog. The wheel scrolls it.
  function permissionMouse({ kind }: MonitorMouseEvent) {
    if (kind === "click") permission = undefined;
    else permissionKey(kind === "wheelUp" ? "up" : "down");
  }

  function overlayKey(key: string) {
    if (permission) permissionKey(key);
    else if (help) {
      if (help.key(key)) help = undefined;
    } else return false;
    return true;
  }

  function hostKey(key: string) {
    if (key === "hostOverview") {
      overview = !overview;
      hostScroll = 0;
      return true;
    }
    if (!overview) return false;
    if (key === "escape" || key === "left") overview = false;
    if (key === "up") hostScroll--;
    if (key === "down") hostScroll++;
    return true;
  }

  function key(key: string) {
    if (overlayKey(key)) return;
    if (beforeSearch) return searchKey(key, beforeSearch);
    if (key === "?") {
      help = createKeyboardHelp();
      return;
    }
    if (hostKey(key) || groupKeypress(key)) return;
    if (verticalKey(key) || jumpKey(key) || detailKey(key) || foldKey(key))
      return;
    viewKey(key);
  }

  function groupKeypress(key: string) {
    if (groupPage && !details) {
      groupPageKey(groupPage, key);
      return true;
    }
    if (details && key === "openGroup") return openGroup();
    if (!groupPage) return false;
    if (key === "previoussession" || key === "nextsession")
      groupPage.step(key === "nextsession" ? 1 : -1);
    return key === "/" || key.endsWith("session");
  }

  function groupPageKey(page: NonNullable<typeof groupPage>, key: string) {
    const shown = page.member();
    if (key === "enter" && shown) {
      page.select(shown.group?.index);
      details = true;
    } else if (key === "left" || key === "escape") groupPage = undefined;
    else page.key(key);
  }

  // Show the group details of the member session in view, with that member
  // selected. From group details this returns like ←.
  function openGroup() {
    const current = currentSession();
    if (!groupPage) {
      const group = groupOf(current);
      if (!group) return true;
      groupPage = createGroupPage(group);
      groupPage.select(current?.group?.index);
    }
    details = false;
    scroll = 0;
    resetDetailSession();
    return true;
  }

  function withinContent(x: number) {
    return x >= firstContentColumn && x <= lastContentColumn;
  }

  function clickDetails({ x, y }: MonitorMouseEvent) {
    const item = headerHits.get(y);
    if (item && detailSessionId === currentSession()?.id && withinContent(x)) {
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
    const next = rowIndex(sessionRows.get(y));
    if (next < 0) return;
    select(next);
    const { group, kind, open } = rows[next];
    if (group && kind === "group") setOpen(group, !open);
    else key("right");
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
    else if (!groupPage) clickSession(event);
  }

  function mouse(event: MonitorMouseEvent) {
    if (options.mouseEnabled === false || overview) return;
    if (permission) return permissionMouse(event);
    if (help) {
      if (help.mouse(event)) help = undefined;
    } else if (!beforeSearch) return pointer(event);
  }

  function pointer(event: MonitorMouseEvent) {
    if (event.kind !== "click") return wheel(event.kind === "wheelUp");
    return click(event);
  }

  function prepareFrame(sessions: MonitorSession[]) {
    if (sessions !== previousSnapshot) {
      previousSnapshot = sessions;
      entries = listEntries(sessions);
      ordered = entries
        .flatMap((entry) =>
          entry.kind === "group" ? entry.group.members : [entry.session],
        )
        .sort(sessionOrder);
      features = {
        worktrees: ordered.some((session) => session.worktree !== undefined),
        hosts:
          hosts.some((h) => h.name !== "local") ||
          ordered.some((s) => s.host && s.host !== "local"),
        groups: entries.some((entry) => entry.kind === "group"),
      };
      if (groupPage) {
        const page = groupPage;
        const entry = entries.find(
          (e) => e.kind === "group" && e.group.key === page.group.key,
        );
        if (entry?.kind === "group") page.update(entry.group);
        else {
          groupPage = undefined;
          details = false;
        }
      }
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
    titles: readonly string[],
  ) {
    const sourceLabel = clean(source);
    const sourceBelow =
      framed && widthOf(`╭─ TAUBE MONITOR ─ ${sourceLabel} ─╮`) > width;
    if (height >= 5)
      lines.push(rule("TAUBE MONITOR", sourceBelow ? "" : sourceLabel, width));
    if (sourceBelow) lines.push(row(clip(sourceLabel, inside)));
    if (inspecting && height >= 3)
      lines.push(detailHeading(titles, mode, width, framed));
    return sourceBelow;
  }

  function filterEntries() {
    const entries: [string, string][] = [];
    if (host !== undefined) entries.push(["Host", clean(host)]);
    if (statusIndex) entries.push(["Status", statusFilters[statusIndex]]);
    if (harness !== undefined) entries.push(["Harness", harness]);
    if (dispatcher !== undefined) entries.push(["Dispatcher", dispatcher]);
    if (caller !== undefined) entries.push(["Caller", clean(caller)]);
    if (viewIndex) entries.push(["View", viewLabels[viewFilters[viewIndex]]]);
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
      filtered && !inspecting ? `${matched}/${ordered.length} visible` : "";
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
    shownView = transcript;
    if (fresh && endScroll === scroll) scroll = Number.MAX_SAFE_INTEGER;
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
      focus = items.findLast((item) => item.expandable || item.message)?.key;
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
    reply?: ReplyPanel,
  ) {
    const { inside, lines, row } = frame;
    const { jump, jumpKey, arrow } = jumpHint();
    const fits = widthOf(jump) <= inside;
    // Whether the reader sat at the end before this frame moved anything.
    const following = endScroll === scroll;
    const layout = inspectedLayout(selected, now, inside, today, transcript);
    const metadata = detailMetadata(selected, inside, now, timestamps, today);
    positionTranscript(layout.items, metadata.length, transcript);
    const content = metadata.concat(layout.rows);
    const maxWithoutFooter = Math.max(0, content.length - capacity);
    const bottom = detailBottom(
      frame,
      selected,
      replyRows(inside, capacity, reply) ??
        (capacity >= 3 &&
          Math.min(scroll, maxWithoutFooter) >= metadata.length),
    );
    followPanel(bottom.length, reply !== undefined, following);
    const room = capacity - bottom.length;
    const reserve = fits && room > 2;
    detailPageSize = Math.max(1, room - Number(reserve));
    scroll = Math.min(scroll, Math.max(0, content.length - room));
    atEnd = scroll + room >= content.length;
    endScroll = atEnd ? scroll : undefined;
    const shown = room - Number(reserve && !atEnd);
    const window = content.slice(scroll, scroll + shown);
    markTranscriptRows(frame, window);
    if (shown < room) appendJump(frame, window, jump, jumpKey, arrow);
    lines.push(...window.map(row), ...bottom);
  }

  // Opening, growing or closing the reply input keeps a reader at the end.
  function followPanel(rows: number, open: boolean, following: boolean) {
    const size = open ? rows : 0;
    if (size !== panelSize && following) scroll = Number.MAX_SAFE_INTEGER;
    panelSize = size;
  }

  // The rows below the timeline: the open reply input, or the facts once
  // the header has scrolled away.
  function detailBottom(
    { framed, width, inside, row }: Frame,
    selected: MonitorSession,
    panel: string[] | boolean,
  ) {
    if (!panel) return [];
    const divider = paint(
      framed ? `├${"─".repeat(width - 2)}┤` : "─".repeat(inside),
      "edge",
    );
    const rows =
      panel === true ? [factsFooter(selected, inside)] : panel.slice(1);
    return [divider, ...rows.map(row)];
  }

  function showSessionDates(today: number) {
    if (dateColumns?.sessions !== rows || dateColumns.day !== today) {
      const dated = (stamp?: string) => {
        const date = new Date(stamp ?? "");
        return (
          Number.isFinite(date.getTime()) && localCalendarDay(date) !== today
        );
      };
      dateColumns = {
        sessions: rows,
        day: today,
        show: rows.some(
          ({ session }) =>
            dated(runStart(session)) ||
            (session.status !== "running" && dated(session.finishedAt)),
        ),
      };
    }
    return dateColumns.show;
  }

  // Rows of the Active section. A short screen shows only the selected section.
  function topHeight(
    capacity: number,
    selected: ListRow | undefined,
    headers: boolean,
  ) {
    if (capacity >= 4)
      return activeHeight(
        capacity,
        activeSessions.length,
        finishedSessions.length,
        headers,
      );
    return !selected || !rowFinished(selected) ? capacity : 0;
  }

  function drawOverview(
    { inside, lines, row }: Frame,
    selected: ListRow | undefined,
    { capacity, spaced, hasAppliedFilter }: ReturnType<typeof bodyLayout>,
    now: number,
    today: number,
  ) {
    const layout: SessionLayout = {
      markSession: (rowOffset, entry) =>
        sessionRows.set(lines.length + rowOffset + 1, entry.key),
      width: inside,
      ...sessionColumns(
        inside,
        now,
        options.columns,
        timestamps,
        today,
        showSessionDates(today),
        features,
      ),
      headers: capacity >= 8 && inside >= 14,
      filtered: hasAppliedFilter,
    };
    const top = topHeight(capacity, selected, layout.headers);
    if (top)
      lines.push(
        ...drawActive(
          activeSessions,
          index,
          top,
          layout,
          features.groups ? kindBreakdown(activeSessions) : "",
          entryCount(activeSessions),
        ).map(row),
      );
    activeRows = sessionRows.size;
    if (spaced) lines.push(row(""));
    if (top < capacity)
      lines.push(
        ...drawFinished(
          finishedSessions,
          index - activeSessions.length,
          capacity - top,
          layout,
          statusBreakdown(finishedSessions),
          entryCount(finishedSessions),
        ).map(row),
      );
  }

  // Details of a member step through its group, other details through the list.
  function stepScope() {
    const members = (groupPage?.group ?? groupOf(currentSession()))?.members
      .length;
    if (members !== undefined) return members > 1 ? "member" : undefined;
    return rows.filter(({ kind }) => kind !== "group").length > 1
      ? "session"
      : undefined;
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
      stopControls?.canStop(selected) ?? false,
      {
        expandable: items.some((item) => item.expandable),
        steps: stepScope(),
        worktree: selected?.worktree !== undefined,
        backTo: groupPage && clean(groupPage.group.name),
        openGroup: !groupPage && selected?.group !== undefined,
        reply: !("reason" in replyAvailability(selected)),
        interrupt: stopControls?.canInterrupt?.(selected) ?? false,
      },
      features.groups || viewIndex ? viewFilters[viewIndex] : undefined,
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
    reply?: ReplyPanel,
  ) {
    const { lines, inset, inside, row, framed, bottom, width } = frame;
    if (groupPage && !details)
      return groupPage.render(
        frame.width,
        frame.height,
        source,
        now,
        timestamps,
        guide.primary,
        groupViews,
        stopControls,
      );
    const selected = currentSession();
    const inspecting = details && selected !== undefined;
    const sourceBelow = drawHeading(
      frame,
      source,
      inspecting,
      breadcrumbs(selected),
    );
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
      drawDetails(
        frame,
        selected,
        body.capacity,
        now,
        today,
        transcript,
        reply,
      );
    else drawOverview(frame, rows[index], body, now, today);
    while (lines.length < body.contentEnd) lines.push(row(""));
    lines.push(...body.messageRows.map((line) => row(paint(line, "title"))));
    if (framed) lines.push(bottom());
    if (beforeSearch)
      lines.push(
        paint(searchPrompt(query, width, guide.primary("search")), "title"),
      );
    else if (body.showFooter && inspecting && reply)
      lines.push(footerLine(reply.hints, width));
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

  function hostFrame(width: number, height: number) {
    const lines = overviewLines(hosts, width);
    const capacity = Math.max(0, height - 2);
    hostScroll = Math.max(0, Math.min(hostScroll, lines.length - capacity));
    const visible = [
      "Host overview",
      ...lines.slice(hostScroll, hostScroll + capacity),
    ];
    while (visible.length < height - 1) visible.push("");
    visible.push("↑↓ Scroll   Esc Back");
    return visible
      .slice(0, height)
      .map((line) => pad(clip(line, width), width))
      .join("\n");
  }

  let groupViews: ReadonlyMap<string, Transcript> = new Map();
  function render(
    sessions: MonitorSession[],
    source: string,
    columns: number,
    rows: number,
    now: number,
    transcript?: Transcript,
    showHelp = true,
    stopControls?: StopControls,
    views: ReadonlyMap<string, Transcript> = new Map(),
    reply?: ReplyPanel,
  ) {
    groupViews = views;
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
    const background = overview
      ? hostFrame(width, height)
      : drawBackground(
          dashboardFrame(width, height),
          source,
          now,
          transcript,
          stopControls,
          reply,
        );
    if (showHelp && permission) {
      const dialog = permissionDialog(
        background,
        width,
        height,
        permission,
        (at) => timestamps.display(at ?? undefined, undefined, true),
        permissionScroll,
        dialogScrollKeys(options.bindings),
      );
      permissionScroll = dialog.scroll;
      permissionPage = dialog.page;
      return dialog.frame;
    }
    return showHelp && help
      ? help.render(background, width, height, options)
      : background;
  }

  return {
    render,
    setHosts(next: HostView[]) {
      hosts = next;
      if (host && !next.some((h) => h.name === host)) host = undefined;
      previousSnapshot = undefined;
    },
    configure,
    key,
    mouse,
    isSearching: () => beforeSearch !== undefined,
    // Help and the permission dialog take the keys until they close.
    isHelping: () => help !== undefined || permission !== undefined,
    selectedSessionId: () => currentSession()?.id,
    inspectedSessionId,
    inspectedSession: () =>
      details && !beforeSearch ? currentSession() : undefined,
    inspectedGroup: () => (details || overview ? undefined : groupPage?.group),
    groupReaders: () => (details || overview ? [] : (groupPage?.readers ?? [])),
  };
}
