export const statuses = [
  "running",
  "completed",
  "failed",
  "interrupted",
] as const;
type Status = (typeof statuses)[number];
export type Session = { id: string; target: string; status: string };

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isKnownStatus(value: string): value is Status {
  return statuses.some((status) => status === value);
}

function sessionFrom(value: Record<string, unknown>): Session {
  const { id, target, status } = value;
  if (!isIdentifier(id) || !isIdentifier(target) || !isIdentifier(status)) {
    throw new Error();
  }
  return { id, target, status };
}

type SessionEvent<T> =
  | { type: "snapshot"; sessions: T[] }
  | { type: "status"; session: T };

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
  constructor(readonly lineNumber: number) {
    super(`Invalid input on line ${lineNumber}.`);
  }
}

export async function* readEvents<T extends Session>(
  input: AsyncIterable<Uint8Array>,
  project: (session: Session, value: Record<string, unknown>) => T,
  { unknownTypes = "reject" }: { unknownTypes?: "skip" | "reject" } = {},
): AsyncGenerator<SessionEvent<T>> {
  function parseSession(value: unknown): T {
    if (!isObject(value)) throw new Error();
    const session = sessionFrom(value);
    return project(session, value);
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  let lineNumber = 0;
  for await (const bytes of lines(input)) {
    lineNumber++;
    let event: SessionEvent<T>;
    try {
      const line = decoder.decode(bytes);
      if (!line.trim()) continue;
      const value: unknown = JSON.parse(line);
      if (!isObject(value) || !isIdentifier(value.type)) throw new Error();
      if (value.type === "snapshot") {
        if (!Array.isArray(value.sessions)) throw new Error();
        event = {
          type: "snapshot",
          sessions: value.sessions.map(parseSession),
        };
      } else if (value.type === "status") {
        event = { type: "status", session: parseSession(value.session) };
      } else if (unknownTypes === "skip") {
        continue;
      } else {
        throw new Error();
      }
    } catch {
      throw new InvalidEventError(lineNumber);
    }
    yield event;
  }
}
