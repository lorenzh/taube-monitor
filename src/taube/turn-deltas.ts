// Reconstruct incremental turn snapshots. Keep the raw event slots because
// Taube's indices include events the timeline skips.
import { matchesHost } from "../hosts.ts";
import { isObject } from "./values.ts";

type RecordValue = Record<string, unknown>;
type Snapshot = RecordValue & { turns: unknown[] };

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function copySlot(
  record: RecordValue,
  key: string,
  index: unknown,
  value: unknown,
) {
  const events = record[key] ?? [];
  if (!Array.isArray(events) || !isIndex(index) || index > events.length)
    return false;
  const next = events.slice();
  next[index] = value;
  record[key] = next;
  return true;
}

function applyText(turn: RecordValue, delta: RecordValue) {
  if (
    typeof turn.response !== "string" ||
    typeof delta.responseAppend !== "string"
  )
    return false;
  turn.response += delta.responseAppend;
  if (delta.index === null || typeof delta.append !== "string") return true;
  if (typeof delta.at === "string") {
    copySlot(turn, "events", delta.index, {
      type: "text",
      at: delta.at,
      text: delta.append,
    });
  } else if (isIndex(delta.index) && Array.isArray(turn.events)) {
    const event: unknown = turn.events[delta.index];
    if (
      isObject(event) &&
      event.type === "text" &&
      typeof event.text === "string"
    )
      copySlot(turn, "events", delta.index, {
        ...event,
        text: event.text + delta.append,
      });
  }
  return true;
}

function changeTurn(turn: RecordValue, delta: RecordValue) {
  switch (delta.type) {
    case "turn_update": {
      const fields = delta.fields;
      if (!isObject(fields)) return false;
      if (
        fields.firstOutputAt != null &&
        typeof fields.firstOutputAt !== "string"
      )
        return false;
      for (const key of ["firstOutputAt", "omittedEvents"]) {
        if (fields[key] !== undefined) turn[key] = fields[key];
      }
      return true;
    }
    case "event":
      return copySlot(turn, "events", delta.index, delta.event);
    case "text":
      return applyText(turn, delta);
    case "turn_end":
      Object.assign(turn, {
        status: delta.status,
        finishedAt: delta.finishedAt,
        stopReason: delta.stopReason,
        interruptedBy: delta.interruptedBy,
      });
      return true;
    default:
      return false;
  }
}

function updateMessage(snapshot: Snapshot, message: unknown) {
  if (!isObject(message)) return false;
  const messages = snapshot.messages ?? [];
  if (!Array.isArray(messages)) return false;
  const index = messages.findIndex(
    (value) => isObject(value) && value.messageId === message.messageId,
  );
  return copySlot(
    snapshot,
    "messages",
    index < 0 ? messages.length : index,
    message,
  );
}

function applyDelta(snapshot: Snapshot, delta: RecordValue) {
  switch (delta.type) {
    case "turn":
      if (!isObject(delta.turn)) return false;
      snapshot.turns = [
        ...snapshot.turns,
        { ...delta.turn, finishedAt: null, stopReason: null, response: "" },
      ];
      return true;
    case "event":
      if (delta.turn === null)
        return copySlot(snapshot, "runEvents", delta.index, delta.event);
      break;
    case "message":
      return updateMessage(snapshot, delta.message);
    case "session":
      if (typeof delta.available !== "boolean") return false;
      snapshot.available = delta.available;
      if (!delta.available) snapshot.turns = [];
      return true;
  }

  if (!isIndex(delta.turn) || delta.turn === 0) return false;
  const index = delta.turn - 1;
  const previous = snapshot.turns[index];
  if (!isObject(previous)) return false;
  const turn = { ...previous };
  if (!changeTurn(turn, delta)) return false;
  snapshot.turns = snapshot.turns.slice();
  snapshot.turns[index] = turn;
  return true;
}

function nextSnapshot(snapshot: Snapshot | undefined, record: RecordValue) {
  if (record.type === "snapshot") {
    if (Array.isArray(record.turns)) return { ...record, turns: record.turns };
    return;
  }
  if (!snapshot) return;
  const next = { ...snapshot };
  if (applyDelta(next, record)) return next;
}

export function createTurnDeltaReader<View>(
  project: (record: unknown) => View,
  host?: string,
) {
  let snapshot: Snapshot | undefined;
  let lastSeq = -1;
  return {
    read(record: unknown) {
      if (!snapshot && (!isObject(record) || record.seq === undefined))
        return project(record);
      if (
        !isObject(record) ||
        !isIndex(record.seq) ||
        record.seq <= lastSeq ||
        !matchesHost(record.host, host)
      )
        return;
      lastSeq = record.seq;
      const next = nextSnapshot(snapshot, record);
      if (!next) return;

      // Commit only snapshots that pass the same checks as the full stream.
      try {
        const view = project(next);
        snapshot = next;
        return view;
      } catch {
        return;
      }
    },
  };
}
