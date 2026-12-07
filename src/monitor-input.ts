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

const mouseButtons = new Map<number, MonitorMouseEvent["kind"]>([
  [0, "click"],
  [64, "wheelUp"],
  [65, "wheelDown"],
]);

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

  function writeBeforeReport(text: string) {
    // Resolve an Escape immediately before a mouse report as a keyboard event.
    let end = text.length;
    while (text[end - 1] === escapeChar) end--;
    if (end > 0) keyboard.write(text.slice(0, end));
    if (end < text.length) emitEscape(text.slice(end));
  }

  function emitMouse(fields: string) {
    const parts = mouseFields.exec(fields);
    if (!parts) return;
    const [, button, xField, yField] = parts;
    const x = Number(xField);
    const y = Number(yField);
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 1 || y < 1)
      return;
    const kind = mouseButtons.get(Number(button));
    if (kind) onMouse({ kind, x, y });
  }

  function write(chunk: Buffer | string) {
    clearTimeout(timer);
    const text = pending + decoder.write(chunk);
    pending = "";
    let start = 0;
    for (const match of text.matchAll(sgr)) {
      const [report, fields, final] = match;
      const preceding = text.slice(start, match.index);
      writeBeforeReport(preceding);
      start = match.index + report.length;
      if (final === undefined) pending = report;
      else if (final === "M") emitMouse(fields);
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
