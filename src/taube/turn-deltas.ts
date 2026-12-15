// Reconstruct the snapshot from Taube's incremental turns stream. Keep raw
// event slots because delta indices include events the timeline skips.
import { matchesHost } from "../hosts.ts";
import { isObject, isSessionStatus } from "./values.ts";

type RecordValue = Record<string, unknown>;
type Snapshot = RecordValue & { turns: unknown[] };

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function turnAt(snapshot: Snapshot, number: unknown) {
  const turn = isIndex(number) && snapshot.turns[number - 1];
  if (!isObject(turn)) throw new Error();
  return turn;
}

function list(record: RecordValue, key: string): unknown[] {
  const value = record[key] ?? [];
  if (!Array.isArray(value)) throw new Error();
  record[key] = value;
  return value;
}

function eventIndex(events: unknown[], index: unknown) {
  if (!isIndex(index) || index > events.length) throw new Error();
  return index;
}

function applyText(turn: RecordValue, delta: RecordValue) {
  if (
    typeof turn.response !== "string" ||
    typeof delta.responseAppend !== "string"
  )
    throw new Error();
  turn.response += delta.responseAppend;
  if (delta.index === null) return;
  const events = list(turn, "events");
  const index = eventIndex(events, delta.index);
  if (typeof delta.append !== "string") throw new Error();
  if (typeof delta.at === "string") {
    events[index] = { type: "text", at: delta.at, text: delta.append };
    return;
  }
  const event = events[index];
  if (
    !isObject(event) ||
    event.type !== "text" ||
    typeof event.text !== "string"
  )
    throw new Error();
  events[index] = { ...event, text: event.text + delta.append };
}

function updateTurn(turn: RecordValue, fields: unknown) {
  if (!isObject(fields)) throw new Error();
  for (const key of ["firstOutputAt", "omittedEvents"]) {
    if (fields[key] !== undefined) turn[key] = fields[key];
  }
}

function applyDelta(snapshot: Snapshot, delta: RecordValue) {
  switch (delta.type) {
    case "turn":
      if (!isObject(delta.turn)) throw new Error();
      snapshot.turns.push({
        ...delta.turn,
        finishedAt: null,
        stopReason: null,
        response: "",
      });
      return true;
    case "turn_update":
      updateTurn(turnAt(snapshot, delta.turn), delta.fields);
      return true;
    case "event": {
      const events =
        delta.turn === null
          ? list(snapshot, "runEvents")
          : list(turnAt(snapshot, delta.turn), "events");
      events[eventIndex(events, delta.index)] = delta.event;
      return true;
    }
    case "text":
      applyText(turnAt(snapshot, delta.turn), delta);
      return true;
    case "turn_end":
      Object.assign(turnAt(snapshot, delta.turn), {
        status: delta.status,
        finishedAt: delta.finishedAt,
        stopReason: delta.stopReason,
        interruptedBy: delta.interruptedBy,
      });
      return true;
    case "message": {
      const message = delta.message;
      if (!isObject(message)) throw new Error();
      const messages = list(snapshot, "messages");
      const index = messages.findIndex(
        (value) => isObject(value) && value.messageId === message.messageId,
      );
      messages[index < 0 ? messages.length : index] = message;
      return true;
    }
    case "session":
      if (!isSessionStatus(delta.status)) throw new Error();
      snapshot.available = delta.available;
      return true;
    default:
      return false;
  }
}

export function createTurnDeltaReader(host?: string) {
  let snapshot: Snapshot | undefined;
  let seq = 0;
  return {
    read(record: unknown) {
      if (!isObject(record) || (!snapshot && record.seq === undefined))
        return record;
      if (
        record.seq !== seq++ ||
        typeof record.type !== "string" ||
        !matchesHost(record.host, host)
      )
        throw new Error();
      if (!snapshot) {
        if (record.type !== "snapshot" || !Array.isArray(record.turns))
          throw new Error();
        snapshot = { ...record, turns: record.turns };
      } else if (!applyDelta(snapshot, record)) {
        return undefined;
      }
      // Snapshot normalization mutates event lists. Leave the wire indices intact.
      return structuredClone(snapshot);
    },
  };
}
