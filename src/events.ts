import type {
  SessionRecord,
  SessionEvent as WatchEvent,
} from "@losoft/taube/contract";
import { isObject, parseEventType, parseStatus } from "./taube/values.ts";

// The four statuses that reports count and the dashboard marks. `queued` is
// left out on purpose: `statuses` feeds src/cli.ts and the dashboard appends
// `queued` itself. `isSessionStatus` in ./taube/values.ts has all five.
export const statuses = [
  "running",
  "completed",
  "failed",
  "interrupted",
] as const;
type Status = (typeof statuses)[number];

// The monitor also reads streams of Taube CLIs older and newer than the
// contract it was built with. Loose keeps the shape of a contract type and
// widens its string values, so that an unknown value is displayed, not
// rejected. The `type` tag stays narrow so that unions still discriminate.
export type Loose<T> = T extends string
  ? string
  : T extends readonly (infer Item)[]
    ? Loose<Item>[]
    : T extends object
      ? { [Key in keyof T]: Key extends "type" ? T[Key] : Loose<T[Key]> }
      : T;

export type Session = Loose<Pick<SessionRecord, "id" | "target" | "status">>;

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isKnownStatus(value: string): value is Status {
  return statuses.some((status) => status === value);
}

function sessionFrom(value: Record<string, unknown>): Session {
  const { id, target } = value;
  const status = parseStatus(value.status);
  if (
    !isIdentifier(id) ||
    !isIdentifier(target) ||
    !isIdentifier(value.status) ||
    !status
  )
    throw new Error();
  return {
    id,
    target,
    status: status.kind === "known" ? status.value : status.raw,
  };
}

// A line of `sessions watch` after each record was projected to T.
type Projected<Event, T> = Event extends { sessions: unknown }
  ? Omit<Event, "sessions"> & { sessions: T[] }
  : Event extends { session: unknown }
    ? Omit<Event, "session"> & { session: T }
    : never;
type SessionEvent<T> = Projected<WatchEvent, T>;

export function applyEvent<T extends Session>(
  sessions: Map<string, T>,
  event: SessionEvent<T>,
) {
  if (event.type === "snapshot") {
    sessions.clear();
    for (const session of event.sessions) sessions.set(session.id, session);
  } else {
    sessions.set(event.session.id, event.session);
  }
}

// Split on LF before decoding so malformed UTF-8 has an exact line number,
// even when a multibyte character crosses a stream chunk boundary.
async function* lines(
  input: AsyncIterable<Uint8Array>,
): AsyncGenerator<Buffer> {
  let parts: Buffer[] = [];
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let start = 0;
    for (
      let end = bytes.indexOf(10);
      end !== -1;
      end = bytes.indexOf(10, start)
    ) {
      parts.push(bytes.subarray(start, end));
      yield Buffer.concat(parts);
      parts = [];
      start = end + 1;
    }
    if (start < bytes.length) parts.push(bytes.subarray(start));
  }
  if (parts.length) yield Buffer.concat(parts);
}

// Keep parser diagnostics independent of the contents of the stream.
export class InvalidEventError extends Error {
  readonly lineNumber: number;

  constructor(lineNumber: number) {
    super(`Invalid input on line ${lineNumber}.`);
    this.lineNumber = lineNumber;
  }
}

export async function* readEvents<T extends Session>(
  input: AsyncIterable<Uint8Array>,
  project: (session: Session, value: Record<string, unknown>) => T,
  {
    unknownTypes = "reject",
    host,
  }: { unknownTypes?: "skip" | "reject"; host?: string } = {},
): AsyncGenerator<SessionEvent<T>> {
  function parseSession(value: unknown): T {
    if (!isObject(value)) throw new Error();
    const session = sessionFrom(value);
    return project(session, value);
  }

  function checkEnvelope(value: Record<string, unknown>) {
    if (host !== undefined && value.host !== undefined && value.host !== host)
      throw new Error();
  }

  function parseTyped(
    value: Record<string, unknown>,
  ): SessionEvent<T> | undefined {
    const parsed = parseEventType(value.type);
    const type = parsed?.kind === "known" ? parsed.value : undefined;
    if (type === "snapshot") {
      if (!Array.isArray(value.sessions)) throw new Error();
      return { type: "snapshot", sessions: value.sessions.map(parseSession) };
    }
    if (type === "status")
      return { type: "status", session: parseSession(value.session) };
    // An unknown or not yet handled type: the monitor skips it, a report
    // rejects it by design.
    if (unknownTypes !== "skip") throw new Error();
  }

  function parseEvent(line: string): SessionEvent<T> | undefined {
    if (!line.trim()) return;
    const value: unknown = JSON.parse(line);
    if (!isObject(value) || !isIdentifier(value.type)) throw new Error();
    checkEnvelope(value);
    return parseTyped(value);
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  let lineNumber = 0;
  for await (const bytes of lines(input)) {
    lineNumber++;
    let event: SessionEvent<T> | undefined;
    try {
      event = parseEvent(decoder.decode(bytes));
    } catch {
      throw new InvalidEventError(lineNumber);
    }
    if (event) yield event;
  }
}
