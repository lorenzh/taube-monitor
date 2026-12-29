// Session timing and ordering shared by list and group projections.
import type { MonitorSession } from "./session.ts";

// A queued or unadmitted run has no run start, even with a legacy timestamp.
export function runStart(session: MonitorSession) {
  if (session.status === "queued" || session.runStartedAt === null) return;
  return session.runStartedAt ?? session.startedAt;
}

// A run that ended before admission waited until it finished. For admitted
// runs the recorded slot wait takes precedence over the timestamp estimate.
export function queueWaitMs(session: MonitorSession) {
  const recorded = session.timing?.slotWaitMs;
  const neverStarted = session.runStartedAt === null;
  const end = neverStarted ? session.finishedAt : session.runStartedAt;
  const estimate =
    end && session.queuedAt
      ? Date.parse(end) - Date.parse(session.queuedAt)
      : undefined;
  return neverStarted ? (estimate ?? recorded) : (recorded ?? estimate);
}

export function isFinished(status: string) {
  return (
    status === "completed" || status === "failed" || status === "interrupted"
  );
}

function stampOf(value: string | undefined, fallback: number) {
  const stamp = Date.parse(value ?? "");
  return Number.isFinite(stamp) ? stamp : fallback;
}

function compareIds(a: MonitorSession, b: MonitorSession) {
  if (a.id < b.id) return -1;
  return a.id > b.id ? 1 : 0;
}

// Active runs precede queued runs and finished runs. IDs break timestamp ties.
export function sessionOrder(a: MonitorSession, b: MonitorSession) {
  const group = Number(isFinished(a.status)) - Number(isFinished(b.status));
  if (group) return group;
  const queue = Number(a.status === "queued") - Number(b.status === "queued");
  if (queue) return queue;
  if (a.status === "queued") {
    const oldest =
      stampOf(a.queuedAt, Infinity) - stampOf(b.queuedAt, Infinity);
    if (oldest) return oldest;
  }
  if (isFinished(a.status)) {
    const newest =
      stampOf(b.finishedAt, -Infinity) - stampOf(a.finishedAt, -Infinity);
    if (newest) return newest;
  }
  return compareIds(a, b);
}

// Group index stays primary across resumes and missing legacy run starts.
export function memberOrder(a: MonitorSession, b: MonitorSession) {
  const index = (a.group?.index ?? 0) - (b.group?.index ?? 0);
  if (index) return index;
  const start = stampOf(runStart(a), 0) - stampOf(runStart(b), 0);
  if (start) return start;
  return compareIds(a, b);
}
