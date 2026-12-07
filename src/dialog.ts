import type { MonitorMouseEvent } from "./monitor-input.ts";
import {
  clip,
  graphemes,
  pad,
  paint,
  rule,
  terminalFrame,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";

type DialogBounds = { x: number; y: number; width: number; height: number };

export function dialogBounds(
  columns: number,
  rows: number,
  preferredWidth: number,
  preferredHeight: number,
): DialogBounds {
  const width = Math.min(
    preferredWidth,
    Math.max(0, columns - (columns >= 56 ? 6 : 0)),
  );
  const height = Math.min(
    preferredHeight,
    Math.max(0, rows - (rows >= 18 ? 4 : 0)),
  );
  return {
    x: Math.floor((columns - width) / 2),
    y: Math.floor((rows - height) / 2),
    width,
    height,
  };
}

export function stopConfirmation(
  background: string,
  columns: number,
  rows: number,
  id: string,
  group = false,
) {
  const { width, height } = dialogBounds(columns, rows, 68, rows);
  const { framed, inside, row, bottom } = terminalFrame(width, height);
  const controls = "Enter Stop  Esc Cancel";
  const idRows = inside >= widthOf(controls) ? wrapText(id, inside) : [];
  const needed = idRows.length + 2 + Number(framed);
  const ready = idRows.length > 0 && needed <= height;
  const lines = ready
    ? [
        rule(group ? "Stop Taube group?" : "Stop Taube run?", "", width),
        ...idRows.map((line) => row(paint(line, "value"))),
        row(paint(controls, "shortcut")),
        ...(framed ? [bottom()] : []),
      ]
    : [paint(clip("Resize to confirm or press Esc", width), "title")];
  const bounds = dialogBounds(columns, rows, width, lines.length);
  return {
    frame: overlayDialog(background, lines.join("\n"), bounds),
    ready,
  };
}

// A wide glyph touching the edge of the dialog cannot be drawn half-visible.
function cellRange(line: string, start: number, end: number) {
  let column = 0;
  let result = "";
  for (const { segment } of graphemes.segment(line)) {
    const next = column + widthOf(segment);
    if (column >= end) break;
    if (next > start) {
      const overlap = Math.min(next, end) - Math.max(start, column);
      result += column >= start && next <= end ? segment : " ".repeat(overlap);
    }
    column = next;
  }
  return result;
}

export function overlayDialog(
  background: string,
  foreground: string,
  bounds: DialogBounds,
): string {
  const rows = background.split("\n");
  const content = foreground.split("\n");
  const end = bounds.x + bounds.width;
  return rows
    .map((row, index) => {
      const plain = Bun.stripANSI(row);
      const y = index - bounds.y;
      if (y < 0 || y >= bounds.height) return paint(plain, "backdrop");
      const width = widthOf(plain);
      const left = bounds.x
        ? paint(cellRange(plain, 0, bounds.x), "backdrop")
        : "";
      const right =
        end < width ? paint(cellRange(plain, end, width), "backdrop") : "";
      return left + pad(content[y] ?? "", bounds.width) + right;
    })
    .join("\n");
}

export function dialogMouse(
  event: MonitorMouseEvent,
  bounds: DialogBounds,
): MonitorMouseEvent | undefined {
  const x = event.x - bounds.x;
  const y = event.y - bounds.y;
  if (x >= 1 && x <= bounds.width && y >= 1 && y <= bounds.height)
    return { ...event, x, y };
}
