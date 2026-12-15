// ACP conversation membership and the run sequence selected for inspection.
import type { MonitorSession } from "./session.ts";

// An ACP ID alone is insufficient: runs must also share a resume chain.
function conversationRuns(
  selected: MonitorSession,
  sessions: readonly MonitorSession[],
) {
  if (!selected.acpSessionId)
    return { ids: [selected.id], incomplete: !!selected.resumedFromSessionId };

  const matching = new Map(
    sessions
      .filter((run) => run.acpSessionId === selected.acpSessionId)
      .map((run) => [run.id, run]),
  );
  matching.set(selected.id, selected);
  const ancestors = new Set([selected.id]);
  let root = selected;
  while (root.resumedFromSessionId) {
    const parent = matching.get(root.resumedFromSessionId);
    if (!parent || ancestors.has(parent.id)) break;
    ancestors.add(parent.id);
    root = parent;
  }

  const children = new Map<string, MonitorSession[]>();
  for (const run of matching.values()) {
    if (!run.resumedFromSessionId) continue;
    const siblings = children.get(run.resumedFromSessionId) ?? [];
    siblings.push(run);
    children.set(run.resumedFromSessionId, siblings);
  }
  const ids = new Set<string>();
  const pending = [root];
  while (pending.length) {
    const run = pending.pop();
    if (!run || ids.has(run.id)) continue;
    ids.add(run.id);
    const next = children.get(run.id);
    if (next)
      pending.push(
        ...next.sort(
          (a, b) =>
            (b.startedAt ?? "").localeCompare(a.startedAt ?? "") ||
            b.id.localeCompare(a.id),
        ),
      );
  }
  return { ids: [...ids], incomplete: !!root.resumedFromSessionId };
}

// Project a linked conversation onto its last run in traversal order.
export function groupConversations(sessions: readonly MonitorSession[]) {
  const byId = new Map(sessions.map((run) => [run.id, run]));
  const grouped = new Set<string>();
  const entries: MonitorSession[] = [];
  for (const run of sessions) {
    if (!run.resumedFromSessionId || grouped.has(run.id)) continue;
    const { ids } = conversationRuns(run, sessions);
    if (ids.length < 2) continue;
    const latest = byId.get(ids[ids.length - 1]);
    if (!latest) continue;
    for (const id of ids) grouped.add(id);
    entries.push({
      ...latest,
      requestId:
        latest.requestId ??
        ids.map((id) => byId.get(id)?.requestId).find(Boolean),
      conversationRunIds: ids,
    });
  }
  return [...sessions.filter((run) => !grouped.has(run.id)), ...entries];
}

// Group members already carry the chosen branch for transcript reading.
export function inspectedRuns(
  selected: MonitorSession,
  sessions: readonly MonitorSession[],
) {
  if (selected.currentPathIds)
    return { ids: selected.currentPathIds, incomplete: false };
  return conversationRuns(selected, sessions);
}
