import { posix, win32 } from "node:path";
import type { MonitorSession, WorktreeChanges } from "./state/session.ts";
import { isFinished, runStart } from "./state/session-order.ts";
import {
  clean,
  stripAnsi,
  type Tone,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";

export function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

export function elapsed(session: MonitorSession, now: number) {
  if (session.status === "queued")
    return duration(now - Date.parse(session.queuedAt ?? ""));
  if (session.runStartedAt === null) return "";
  const end =
    session.status === "running" ? now : Date.parse(session.finishedAt ?? "");
  return duration(end - Date.parse(runStart(session) ?? ""));
}

export function asciiLocale() {
  const locale = process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG;
  return locale === "C" || locale === "POSIX";
}

export function worktreeMark() {
  return asciiLocale() ? "wt:" : "⑂";
}

export function worktreeName(path: string) {
  return clean((path.startsWith("/") ? posix : win32).basename(path));
}

export function worktreeLabel(session: MonitorSession) {
  if (session.worktree)
    return `${worktreeMark()} ${worktreeName(session.worktree.path)}`;
}

// The worktree path relative to the project, such as .worktrees/name.
// A worktree outside the project keeps its full path.
function projectRelative(path: string, session: MonitorSession) {
  const project = session.dispatcherProject ?? session.dispatcherCwd;
  if (!project) return path;
  const paths = path.startsWith("/") ? posix : win32;
  const relative = paths.relative(project, path);
  return relative && !relative.startsWith("..") && !paths.isAbsolute(relative)
    ? relative
    : path;
}

// Where a worktree lives and which branch it has, such as
// ".worktrees/name on taube/name".
export function worktreeLocation(session: MonitorSession) {
  const tree = session.worktree;
  if (tree) return `${projectRelative(tree.path, session)} on ${tree.branch}`;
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

export function cleanTranscript(value: string) {
  return stripAnsi(value)
    .replace(/\r\n|[\r\u0085\u2028\u2029]/gu, "\n")
    .replaceAll("\t", "    ")
    .replace(/(?![\n\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}]/gu, "");
}

export function transcriptText(value: string, width: number) {
  return wrapText(cleanTranscript(value), width);
}

export type DetailField = readonly [string, string | number | undefined, Tone?];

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

export function repositoryRows(session: MonitorSession): DetailField[] {
  const { repository, delivery } = session.worktree ?? {};
  const failure = session.repositoryFailureCode;
  const source = repository?.source === "url" ? "URL" : repository?.source;
  const provenance = [
    source,
    repository?.id,
    repository?.sourceDirty ? "dirty source" : undefined,
  ].filter(Boolean);
  const status = [
    delivery?.status,
    delivery?.mode && `(${delivery.mode})`,
  ].filter(Boolean);
  const rows: DetailField[] = [
    ["Repository", provenance.join(" · ") || undefined],
    ["Delivery", status.join(" ") || undefined],
    ["Result", delivery?.partial ? "Partial" : undefined],
    ["Result ref", delivery?.ref],
    ["Pinned OID", delivery?.oid],
    ["Head OID", delivery?.headOid],
    ["Uncommitted", delivery?.uncommitted],
    ["Updated", delivery?.updatedAt],
    ["Delivery error", delivery?.errorCode],
    ["Dispatch error", failure === delivery?.errorCode ? undefined : failure],
  ];
  return rows.filter(([, value]) => value !== undefined);
}
