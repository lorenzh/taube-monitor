// The dashboard accepts membership decisions only from exact committed frames.
import type {
  SourceFrame,
  SourceNotice,
  SourceReader,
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
  function commit(notice: Extract<SourceNotice, { kind: "fresh" }>) {
    const frame = reader.readSource(notice);
    const previous = frames.get(notice.host);
    if (
      !frame ||
      (previous?.epoch === frame.epoch && previous.snapshot >= frame.snapshot)
    )
      return false;
    frames.set(notice.host, frame);
    return true;
  }
  function reset(next: string) {
    if (contextId === next) return false;
    contextId = next;
    epochs.clear();
    frames.clear();
    return true;
  }
  function invalidate(
    notice: Extract<SourceNotice, { kind: "stale" | "retired" }>,
    previousEpoch: number,
  ) {
    if (notice.epoch === previousEpoch || !isCurrentNotice(notice))
      return false;
    frames.delete(notice.host);
    return true;
  }
  return {
    accept(notice: SourceNotice) {
      if (notice.kind === "reset")
        return isCurrentNotice(notice) && reset(notice.contextId);
      if (notice.contextId !== contextId) return false;
      const { host, epoch } = notice;
      const previousEpoch = epochs.get(host) ?? -1;
      if (epoch < previousEpoch) return false;
      if (notice.kind === "fresh") {
        if (!commit(notice)) return false;
      } else if (!invalidate(notice, previousEpoch)) return false;
      epochs.set(host, epoch);
      return true;
    },
    frame(host: string) {
      const frame = frames.get(host);
      return frame && reader.readSource(frame);
    },
  };
}
