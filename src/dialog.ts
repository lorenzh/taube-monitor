import type { MonitorMouseEvent } from "./monitor-input.ts";
import {
  clean,
  clip,
  graphemes,
  pad,
  paint,
  rule,
  stripAnsi,
  terminalFrame,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";
import { type Permission, permissionOutcome } from "./timeline.ts";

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

// A confirmation that is ready only when its subject and keys fit whole.
function confirmationDialog(
  background: string,
  columns: number,
  rows: number,
  title: string,
  controls: string,
  body: (inside: number) => string[],
) {
  const { width, height } = dialogBounds(columns, rows, 68, rows);
  const { framed, inside, row, bottom } = terminalFrame(width, height);
  const content = inside >= widthOf(controls) ? body(inside) : [];
  const needed = content.length + 2 + Number(framed);
  const ready = content.length > 0 && needed <= height;
  const lines = ready
    ? [
        rule(title, "", width),
        ...content.map(row),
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

export function stopConfirmation(
  background: string,
  columns: number,
  rows: number,
  id: string,
  group = false,
) {
  return confirmationDialog(
    background,
    columns,
    rows,
    group ? "Stop Taube group?" : "Stop Taube run?",
    "Enter Stop  Esc Cancel",
    (inside) => wrapText(id, inside).map((line) => paint(line, "value")),
  );
}

export function interruptConfirmation(
  background: string,
  columns: number,
  rows: number,
  {
    title,
    lines,
    controls,
  }: {
    title: string;
    lines: readonly string[];
    controls: string;
  },
) {
  const [id, ...warnings] = lines;
  return confirmationDialog(
    background,
    columns,
    rows,
    title,
    controls,
    (inside) => [
      ...wrapText(clean(id), inside).map((line) => paint(line, "value")),
      ...warnings.flatMap((line) => wrapText(clean(line), inside)),
    ],
  );
}

export const permissionReadOnly =
  "Read only. The monitor does not answer permission requests. The caller that dispatched the run decides.";

function permissionBody(
  event: Permission,
  time: (at?: string | null) => string,
  inside: number,
) {
  return [
    ...wrapText(clean(event.description), inside).map((line) =>
      paint(line, "value"),
    ),
    "",
    ...wrapText(`Status   ${permissionOutcome(event, time)}`, inside),
    ...wrapText(`Request  ${clean(event.requestId)}`, inside),
    "",
    ...wrapText(permissionReadOnly, inside),
  ];
}

// Show a permission request as Taube recorded it in the turn journal. The
// monitor makes no permission-channel calls, so it has no options to offer.
// A long description scrolls: the result carries the clamped offset and the
// page size for the next key.
// Keep the position visible. Drop the last key hints that do not fit.
function scrollControls(
  hints: readonly string[],
  position: string,
  width: number,
) {
  for (let count = hints.length; count > 0; count--) {
    const line = ["Esc Close", ...hints.slice(0, count), position].join("  ");
    if (widthOf(line) <= width) return line;
  }
  return `Esc Close  ${position}`;
}

export function permissionDialog(
  background: string,
  columns: number,
  rows: number,
  event: Permission,
  time: (at?: string | null) => string,
  offset = 0,
  // Hints for the active scroll and page keys, such as "↑/↓ scroll".
  scrollKeys: readonly string[] = [],
) {
  const { width, height } = dialogBounds(columns, rows, 72, rows);
  const { framed, inside, row, bottom } = terminalFrame(width, height);
  const body = permissionBody(event, time, inside);
  const room = Math.max(0, height - 2 - Number(framed));
  const scroll = Math.max(0, Math.min(offset, body.length - room));
  const controls =
    body.length > room
      ? scrollControls(scrollKeys, `${scroll + room}/${body.length}`, inside)
      : "Esc Close";
  const lines =
    inside > 0 && room > 0
      ? [
          rule("Permission request", "", width),
          ...body.slice(scroll, scroll + room).map(row),
          row(paint(clip(controls, inside), "shortcut")),
          ...(framed ? [bottom()] : []),
        ]
      : [paint(clip("Resize to read or press Esc", width), "title")];
  const bounds = dialogBounds(columns, rows, width, lines.length);
  return {
    frame: overlayDialog(background, lines.join("\n"), bounds),
    scroll,
    page: Math.max(1, room),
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
      const plain = stripAnsi(row);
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
