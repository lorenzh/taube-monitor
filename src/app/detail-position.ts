// Match inspected conversations and relocate the visible row after a layout change.
import type { MonitorSession } from "../state/session.ts";
import type { TimelineItem } from "../timeline.ts";
import type { Transcript } from "../turns.ts";

export function sameConversation(
  previous: MonitorSession,
  next: MonitorSession,
) {
  if (
    (previous.host ?? "local") !== (next.host ?? "local") ||
    previous.dispatcher !== next.dispatcher ||
    previous.group?.id !== next.group?.id ||
    previous.group?.index !== next.group?.index
  )
    return false;
  const runs = previous.conversationRunIds ?? [previous.id];
  return (next.conversationRunIds ?? [next.id]).some((id) => runs.includes(id));
}

export function retainPath(
  view: Transcript | undefined,
  path: readonly string[],
): Transcript | undefined {
  if (view?.kind !== "ready") return;
  const includes = (id?: string) => path.includes(id ?? view.sessionId);
  if (
    includes() &&
    view.turns.every((turn) => includes(turn.runId)) &&
    view.runs?.every((run) => includes(run.id)) !== false &&
    view.messages?.every((message) => includes(message.runId)) !== false
  )
    return view;
  const runs = view.runs?.filter((run) => includes(run.id));
  const turns = view.turns.filter((turn) => includes(turn.runId));
  const messages = view.messages?.filter((message) => includes(message.runId));
  if (!runs?.length && !turns.length && !messages?.length && !includes())
    return;
  return {
    ...view,
    runs,
    turns,
    messages,
    runEvents: includes() ? view.runEvents : undefined,
  };
}

export function restoreTimelineRow(
  previous: TimelineItem[],
  next: TimelineItem[],
  top: number,
  replaced: boolean,
) {
  const index = previous.findIndex((item) => item.end > top);
  const anchor = previous[index];
  if (!anchor) return replaced ? next[0]?.start : undefined;
  const byKey = new Map(next.map((item) => [item.key, item]));
  const survivor =
    byKey.get(anchor.key) ??
    previous.slice(0, index).findLast((item) => byKey.has(item.key)) ??
    previous.slice(index + 1).find((item) => byKey.has(item.key));
  const item = survivor && byKey.get(survivor.key);
  if (!item) return next[0]?.start;
  // A row just below metadata or a separator can sit below the viewport top.
  return Math.min(item.end - 1, item.start + top - anchor.start);
}
