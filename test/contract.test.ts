import { expect, test } from "bun:test";
import {
  contractVersion,
  type SessionRecord,
  type TurnChange,
  type TurnsSnapshot,
} from "@losoft/taube/contract";
import type { Session } from "../src/state/session.ts";
import type { TurnsInput, UnfilteredTurnEvent } from "../src/turns.ts";

// These functions fail `bun run check` when a line that Taube writes no
// longer fits the type the monitor reads it as.
export const session = (record: SessionRecord): Session => record;
export const turns = (snapshot: TurnsSnapshot): TurnsInput => snapshot;
export const deltaEvent = (
  delta: Extract<TurnChange, { type: "event" }>,
): UnfilteredTurnEvent => delta.event;

test("the monitor is written for version 1 of the stream contract", () => {
  // A new version marks a breaking change: review src/events.ts and
  // src/turns.ts against it before raising this number.
  expect(contractVersion).toBe(1);
});
