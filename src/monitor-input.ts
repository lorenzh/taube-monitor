import { emitKeypressEvents, type Key } from "node:readline";
import { PassThrough } from "node:stream";
import { StringDecoder } from "node:string_decoder";

export type MonitorMouseEvent = {
  kind: "click" | "wheelUp" | "wheelDown";
  x: number;
  y: number;
};

const escapeChar = "\x1b";
const escapeTimeout = 500;
const mouseFields = /^(\d+);(\d+);(\d+)$/;

export function createMonitorInput(
  onKey: (text: string | undefined, key: Key) => void,
  onMouse: (event: MonitorMouseEvent) => void,
) {
  const decoder = new StringDecoder("utf8");
  const keyboard = new PassThrough();
  emitKeypressEvents(keyboard);
  keyboard.on("keypress", onKey);

  // Match a complete CSI report with the SGR prefix, or hold an unfinished
  // prefix (including doubled Escapes used by some terminal keyboard sequences).
  const sgr = new RegExp(
    String.raw`${escapeChar}\[<([0-?]*[ -/]*)([@-~])|${escapeChar}+(?:\[(?:<[0-?]*[ -/]*)?)?(?!.)`,
    "gs",
  );
  let pending = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  function emitEscape(sequence: string) {
    onKey(undefined, { sequence, name: "escape", meta: true });
  }

  function write(chunk: Buffer | string) {
    clearTimeout(timer);
    const text = pending + decoder.write(chunk);
    pending = "";
    let start = 0;
    for (const match of text.matchAll(sgr)) {
      const [report, fields, final] = match;
      const preceding = text.slice(start, match.index);
      // Resolve an Escape immediately before a mouse report as a keyboard event.
      let end = preceding.length;
      while (preceding[end - 1] === escapeChar) end--;
      if (end > 0) keyboard.write(preceding.slice(0, end));
      if (end < preceding.length) emitEscape(preceding.slice(end));
      start = match.index + report.length;
      if (final === undefined) {
        pending = report;
      } else if (final === "M") {
        const parts = mouseFields.exec(fields);
        if (!parts) continue;
        const button = Number(parts[1]);
        const x = Number(parts[2]);
        const y = Number(parts[3]);
        if (
          !Number.isSafeInteger(x) ||
          !Number.isSafeInteger(y) ||
          x < 1 ||
          y < 1
        )
          continue;
        const kind =
          button === 0
            ? "click"
            : button === 64
              ? "wheelUp"
              : button === 65
                ? "wheelDown"
                : undefined;
        if (kind) onMouse({ kind, x, y });
      }
    }
    if (start < text.length) keyboard.write(text.slice(start));
    if (pending.endsWith(escapeChar)) {
      // Readline normally resolves a lone Escape after this same delay.
      timer = setTimeout(() => {
        const sequence = pending;
        pending = "";
        emitEscape(sequence);
      }, escapeTimeout);
    }
  }

  function close() {
    clearTimeout(timer);
    keyboard.off("keypress", onKey);
    keyboard.destroy();
  }

  return { write, close };
}
