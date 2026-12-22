// Group rows and their members, including explicit resumes before ACP admission.

import type { MonitorSession } from "./session.ts";
import { groupConversations } from "./session-lineage.ts";
import {
  isFinished,
  memberOrder,
  runStart,
  sessionOrder,
} from "./session-order.ts";
import type { WorkflowRun } from "./workflows.ts";

export type GroupEntry = {
  key: string;
  workflow?: WorkflowRun;
  name: string;
  size: number;
  members: MonitorSession[];
  summary: MonitorSession;
};

export type ListEntry =
  | { kind: "session"; session: MonitorSession }
  | { kind: "group"; group: GroupEntry };

// The smallest positive Number is written as 5e-324. Sum the reported
// decimal representations exactly before converting each total for display.
const costDecimalPlaces = 324;

function decimalCostUnits(amount: number) {
  const [mantissa, exponent = "0"] = String(amount).split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const shift = costDecimalPlaces + Number(exponent) - fraction.length;
  return BigInt(whole + fraction) * 10n ** BigInt(shift);
}

export function groupCosts({ members, size }: GroupEntry) {
  const units = new Map<string, bigint>();
  let reported = 0;
  for (const { contextWindow } of members) {
    if (!contextWindow?.cost) continue;
    const { amount, currency } = contextWindow.cost;
    units.set(currency, (units.get(currency) ?? 0n) + decimalCostUnits(amount));
    reported++;
  }
  const totals = Array.from(
    units,
    ([currency, amount]) =>
      [currency, Number(`${amount}e-${costDecimalPlaces}`)] as const,
  );
  return { totals, partial: reported < size };
}

// Taube names a group within its dispatcher, so the host and dispatcher join the key.
function groupKey({ group, host, dispatcher }: MonitorSession) {
  if (group)
    return `group:${JSON.stringify([host ?? "local", dispatcher ?? "", group.id])}`;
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
    masterGeneration: first.masterGeneration,
    stale: first.stale,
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
  const stamp = Date.parse(runStart(run) ?? run.queuedAt ?? "");
  return Number.isFinite(stamp) ? stamp : -Infinity;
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

function workflowEntry(
  run: WorkflowRun,
  members: MonitorSession[],
): GroupEntry {
  const key = `workflow:${run.runId}`;
  const targets = [
    ...new Set([...run.harnesses, ...members.map((m) => m.target)]),
  ];
  const target =
    targets.length > 1 ? `${targets.length} agents` : (targets[0] ?? "—");
  members.sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""));
  return {
    key,
    name: run.name,
    workflow: run,
    members,
    size: members.length,
    summary: {
      id: `${key}:${run.epoch ?? 0}`,
      rawId: run.runId,
      requestId: run.name,
      dispatcher: run.dispatcher,
      status: run.status,
      target,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      cwd: run.cwd,
    },
  };
}

// Members of one group dispatch become one entry. Older records stay single.
// Group members build their resume tree from the raw runs. Single sessions
// collapse conversations as before.
export function listEntries(
  sessions: readonly MonitorSession[],
  runs: readonly WorkflowRun[] = [],
): ListEntry[] {
  const workflows = new Map(
    runs.map((run) => [run.runId, [] as MonitorSession[]]),
  );
  const singles: MonitorSession[] = [];
  const groups = new Map<string, MonitorSession[]>();
  for (const session of sessions) {
    const workflow =
      session.workflow &&
      (session.host ?? "local") === "local" &&
      workflows.get(session.workflow.runId);
    if (workflow) {
      workflow.push(session);
      continue;
    }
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
  for (const run of runs)
    entries.push({
      kind: "group",
      group: workflowEntry(run, workflows.get(run.runId) ?? []),
    });
  return entries.sort((a, b) => sessionOrder(entrySession(a), entrySession(b)));
}
