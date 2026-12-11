// The boundary where values of Taube's streams enter the monitor and the
// Claude Code plugin: statuses, watch event types, optional fields and the
// record guard. A value this build does not know comes back as
// `{ kind: "unknown", raw }`; nothing here throws.
//
// This file exists twice, byte for byte: here and as
// plugins/taube-monitor/hooks/taube-values.ts, because the plugin installs
// only its own directory and cannot import src/ (#137). It holds only
// `import type` and erasable syntax so both copies load without Bun or a
// build step. test/taube/values.test.ts compares the copies.
import type { SessionEvent, SessionStatus } from "@losoft/taube/contract";

type EventType = SessionEvent["type"];

export type Parsed<Known extends string> =
  | { kind: "known"; value: Known }
  | { kind: "unknown"; raw: string };

// Every status of the contract, active ones first. The monitor's own
// four-status list in src/events.ts stays separate: it feeds the report
// counts and has no `queued`. A test pins this list to `sessionStatuses`
// of `@losoft/taube/contract`.
export const knownStatuses = [
  "queued",
  "running",
  "completed",
  "failed",
  "interrupted",
] as const satisfies readonly SessionStatus[];

export const knownEventTypes = [
  "snapshot",
  "status",
] as const satisfies readonly EventType[];

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseOpen<Known extends string>(
  value: unknown,
  known: readonly Known[],
): Parsed<Known> | undefined {
  if (typeof value !== "string") return;
  const match = known.find((candidate) => candidate === value);
  return match === undefined
    ? { kind: "unknown", raw: value }
    : { kind: "known", value: match };
}

// A string that is no status of this build is `unknown`; a value that is no
// string at all is `undefined`.
export function parseStatus(value: unknown) {
  return parseOpen(value, knownStatuses);
}

export function parseEventType(value: unknown) {
  return parseOpen(value, knownEventTypes);
}

// Five contract statuses plus any other string. A turn with a status of a
// newer Taube is shown with that status, not dropped.
export function isSessionStatus(value: unknown): value is string {
  return parseStatus(value) !== undefined;
}

// A field that Taube may omit: its default when absent or not a string.
export function stringOr<Default>(value: unknown, fallback: Default) {
  return typeof value === "string" ? value : fallback;
}
