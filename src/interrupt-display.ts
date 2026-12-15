// How the monitor shows turns that `sessions send --interrupt` cancelled.

import { asciiLocale } from "./session-presentation.ts";
import type { MonitorSession } from "./state/session.ts";
import { clean } from "./terminal-chrome.ts";
import type { InterruptedBy, Turn } from "./turns.ts";

export function interruptSign() {
  return asciiLocale() ? "~" : "↻";
}

function forcedSign() {
  return asciiLocale() ? "x" : "■";
}

// The list marker with the number of interrupts, such as ↻2.
export function interruptMark(session: MonitorSession) {
  const count = session.interrupted?.length;
  return count ? `${interruptSign()}${count}` : "";
}

// Interrupted turns by outcome. The run status is counted on its own.
export function interruptSummary({ interrupted }: MonitorSession) {
  if (!interrupted?.length) return;
  const forced = interrupted.filter(
    (turn) => turn.outcome === "forced_stop",
  ).length;
  const redirected = interrupted.length - forced;
  return [
    redirected &&
      `${redirected} redirected ${redirected === 1 ? "turn" : "turns"}`,
    forced && `${forced} forced stop`,
  ]
    .filter(Boolean)
    .join(" · ");
}

// The dispatcher that interrupted, with its caller conversation when it adds
// information.
function actorText({ dispatcher, caller }: InterruptedBy) {
  const conversation = caller && `${caller.host}:${caller.conversationId}`;
  if (!dispatcher) return clean(conversation ?? "unknown dispatcher");
  return clean(
    conversation && conversation !== dispatcher
      ? `${dispatcher} (${conversation})`
      : dispatcher,
  );
}

export function interruptLines(
  turn: number,
  by: InterruptedBy,
  facts: { elapsed: string | null; at: string; next?: number },
) {
  const forced = by.outcome === "forced_stop";
  const heading = [
    `${forced ? forcedSign() : interruptSign()} turn ${turn} cancelled by interrupt`,
    forced ? "forced stop" : "redirected",
    facts.elapsed,
  ]
    .filter(Boolean)
    .join(" · ");
  const lines = [heading, `by ${actorText(by)} · ${facts.at}`];
  // A forced stop has no next turn, so it never links one.
  if (!forced && facts.next !== undefined)
    lines.push(`→ continued in turn ${facts.next}`);
  return lines;
}

// A redirected turn continues in the later turn of the same run that carries
// the interrupting message ID. Both maps use the shown turn numbers.
export function redirectLinks(turns: readonly Turn[]) {
  const to = new Map<number, number>();
  const from = new Map<number, number>();
  for (const turn of turns) {
    const by = turn.interruptedBy;
    if (by?.outcome !== "redirected") continue;
    const next = turns.find(
      (other) =>
        other.messageId === by.messageId &&
        other.runId === turn.runId &&
        other.number > turn.number,
    );
    if (!next) continue;
    to.set(turn.number, next.number);
    from.set(next.number, turn.number);
  }
  return { to, from };
}
