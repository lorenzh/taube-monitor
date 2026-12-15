// The dashboard accepts membership decisions only from exact committed frames.
import type {
  SourceFrame,
  SourceNotice,
  SourceReader,
  SourceRevision,
} from "../taube/source-frames.ts";

export function createSourceSelection(
  reader: SourceReader,
  isCurrentNotice: (
    notice: Exclude<SourceNotice, { kind: "fresh" }>,
  ) => boolean,
) {
  let contextId: string | undefined;
  const epochs = new Map<string, number>();
  const frames = new Map<string, SourceFrame>();
  const listed = new Map<string, SourceFrame>();
  const epochFor = (host: string) => epochs.get(host) ?? -1;
  function project(revision: SourceRevision) {
    const { host, epoch } = revision;
    if (revision.contextId !== contextId || epoch < epochFor(host))
      return false;
    const frame = reader.readSource(revision);
    const previous = frames.get(host);
    if (
      !frame ||
      (previous?.epoch === frame.epoch && previous.snapshot >= frame.snapshot)
    )
      return false;
    frames.set(host, frame);
    listed.set(host, frame);
    epochs.set(host, epoch);
    return true;
  }
  function reset(next: string) {
    if (contextId === next) return false;
    contextId = next;
    epochs.clear();
    frames.clear();
    listed.clear();
    return true;
  }
  function invalidate(
    notice: Extract<SourceNotice, { kind: "stale" | "retired" }>,
    previousEpoch: number,
  ) {
    if (notice.epoch === previousEpoch || !isCurrentNotice(notice))
      return false;
    frames.delete(notice.host);
    if (notice.kind === "retired") listed.delete(notice.host);
    return true;
  }
  return {
    project,
    rows: () => [...listed.values()].flatMap((frame) => frame.rows),
    accept(notice: SourceNotice) {
      if (notice.kind === "fresh") return project(notice);
      if (notice.kind === "reset")
        return isCurrentNotice(notice) && reset(notice.contextId);
      if (notice.contextId !== contextId) return false;
      const { host, epoch } = notice;
      const previousEpoch = epochFor(host);
      if (epoch < previousEpoch) return false;
      if (!invalidate(notice, previousEpoch)) return false;
      epochs.set(host, epoch);
      return true;
    },
    frame(host: string) {
      const frame = frames.get(host);
      return frame && reader.readSource(frame);
    },
  };
}
