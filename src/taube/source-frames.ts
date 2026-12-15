// Committed watch rows are addressable only while their source revision is current.
import { randomUUID } from "node:crypto";
import type { MonitorSession } from "../state/session.ts";

export type SourceRevision = Readonly<{
  contextId: string;
  host: string;
  epoch: number;
  snapshot: number;
}>;

export type SourceFrame = SourceRevision &
  Readonly<{ rows: readonly MonitorSession[] }>;

export type SourceNotice =
  | {
      kind: "stale" | "retired";
      contextId: string;
      host: string;
      epoch: number;
    }
  | ({ kind: "fresh" } & SourceRevision)
  | { kind: "reset"; contextId: string };

export type SourceReader = {
  readSource(revision: SourceRevision): SourceFrame | undefined;
};

function sameRevision(
  frame: SourceFrame | undefined,
  revision: SourceRevision,
) {
  return (
    frame?.contextId === revision.contextId &&
    frame.host === revision.host &&
    frame.epoch === revision.epoch &&
    frame.snapshot === revision.snapshot
  );
}

export function createSourceFrames() {
  let contextId = randomUUID();
  const epochs = new Map<string, number>();
  const frames = new Map<string, SourceFrame>();
  const epochFor = (host: string) => epochs.get(host) ?? 0;
  return {
    get contextId(): string {
      return contextId;
    },
    epochFor,
    reset(): SourceNotice {
      contextId = randomUUID();
      epochs.clear();
      frames.clear();
      return { kind: "reset", contextId };
    },
    invalidate(host: string, kind: "stale" | "retired"): SourceNotice {
      const epoch = epochFor(host) + 1;
      epochs.set(host, epoch);
      frames.delete(host);
      return { kind, contextId, host, epoch };
    },
    commit(host: string, rows: Iterable<MonitorSession>): SourceRevision {
      const epoch = epochFor(host);
      const snapshot = (frames.get(host)?.snapshot ?? 0) + 1;
      const revision = { contextId, host, epoch, snapshot };
      frames.set(
        host,
        Object.freeze({ ...revision, rows: Object.freeze([...rows]) }),
      );
      return revision;
    },
    readSource(revision: SourceRevision) {
      const frame = frames.get(revision.host);
      return sameRevision(frame, revision) ? frame : undefined;
    },
    isCurrentNotice(notice: Exclude<SourceNotice, { kind: "fresh" }>) {
      if (notice.contextId !== contextId) return false;
      if (notice.kind === "reset") return true;
      return epochFor(notice.host) === notice.epoch && !frames.has(notice.host);
    },
  };
}
