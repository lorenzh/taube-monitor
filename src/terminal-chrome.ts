import { stripVTControlCharacters } from "node:util";
import stringWidth from "string-width";

// Use terminal palette roles so text and focus follow the user's theme.
const tones = {
  edge: "2",
  backdrop: "2;39",
  title: "1",
  label: "3",
  accent: "1;96",
  project: "94",
  harness: "95",
  prompt: "1;95",
  answer: "1;36",
  shortcut: "1;33",
  value: "1;94",
  focus: "1;4;96",
  running: "96",
  queued: "34",
  completed: "92",
  failed: "91",
  interrupted: "93",
  redirected: "90",
};
export type Tone = keyof typeof tones;

export function paint(text: string, tone: Tone) {
  return process.env.NO_COLOR === undefined && text
    ? `\x1b[${tones[tone]}m${text}\x1b[0m`
    : text;
}

export const stripAnsi = stripVTControlCharacters;

export function clean(value: string) {
  return stripAnsi(value).replace(
    /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu,
    " ",
  );
}

export const graphemes = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});
// A frame measures the same labels and graphemes repeatedly. Bound both
// the number and size of cached strings so long transcripts bypass the cache.
const widths = new Map<string, number>();
export function widthOf(text: string) {
  if (text.length > 512) return stringWidth(text);
  const known = widths.get(text);
  if (known !== undefined) return known;
  const cells = stringWidth(text);
  if (widths.size >= 1024) widths.clear();
  widths.set(text, cells);
  return cells;
}

// Clip plain text before adding color. A wide glyph or combining sequence
// must never be split between the last cell of one row and the next row.
export function clip(text: string, width: number, ending = "…") {
  if (width <= 0) return "";
  if (widthOf(text) <= width) return text;
  let used = 0;
  let result = "";
  for (const { segment } of graphemes.segment(text)) {
    used += widthOf(segment);
    if (used > width - widthOf(ending)) break;
    result += segment;
  }
  return `${result}${ending}`;
}

// A CLI diagnostic as one bounded line.
export function oneLine(text: string) {
  return clip(clean(text).replace(/\s+/g, " ").trim(), 400);
}

export function pad(text: string, width: number) {
  return text + " ".repeat(Math.max(0, width - widthOf(text)));
}

export function rule(
  title: string,
  badge: string,
  width: number,
  divider = false,
) {
  const left = divider ? "├─ " : "╭─ ";
  const end = divider ? "┤" : "╮";
  const right = badge ? ` ${badge} ` : "";
  const corner = badge ? `─${end}` : end;
  const cells = width - widthOf(`${left}${title} ${right}${corner}`);
  if (cells < 0)
    return paint(clip(badge ? `${title} · ${badge}` : title, width), "accent");
  return (
    paint(left, "edge") +
    paint(title, "accent") +
    paint(` ${"─".repeat(cells)}`, "edge") +
    right +
    paint(corner, "edge")
  );
}

export function terminalFrame(width: number, height: number) {
  const framed = width >= 24 && height >= 9;
  const inset = framed ? 2 : 0;
  const inside = width - 2 * inset;
  return {
    framed,
    inset,
    inside,
    row: (line: string) =>
      framed
        ? paint("│ ", "edge") + pad(line, inside) + paint(" │", "edge")
        : line,
    bottom: () => paint(`╰${"─".repeat(width - 2)}╯`, "edge"),
  };
}

// Keep counts beside their section even when there is no room for the breakdown.
export function sectionRule(
  title: string,
  count: string,
  width: number,
  aside = "",
) {
  const countWidth = widthOf(count);
  if (count && countWidth + 2 >= width)
    return paint(clip(count, width), "title");
  const label = clip(title, width - (count ? countWidth + 2 : 0));
  const lead = paint(label, "accent") + (count ? `  ${count}` : "");
  const room = width - widthOf(lead);
  if (room < 3) return lead;
  const tail = aside && widthOf(aside) + 5 <= room ? `  ${aside}` : "";
  return (
    lead + paint(`  ${"─".repeat(room - 2 - widthOf(tail))}`, "edge") + tail
  );
}

export function selectionMarker(selected: boolean) {
  return selected ? "› " : "  ";
}

// Hints are measured as plain text, then the keys get their own weight.
export function footerLine(text: string, width: number) {
  const line = clip(text, width);
  return pad(
    line.replace(
      /(^| {2,})([^\s│]+)(?= \S)/gu,
      (_, space: string, key: string) => space + paint(key, "shortcut"),
    ),
    width,
  );
}

// Preserve hard breaks and indentation. Drop inter-word spaces at soft breaks,
// then wrap oversized words at terminal grapheme boundaries.
export function wrapText(value: string, width: number) {
  const rows: string[] = [];
  for (const text of value.split("\n")) {
    if (widthOf(text) <= width) rows.push(text);
    else wrapParagraph(text, width, rows);
  }
  return rows;
}

function wrapParagraph(text: string, width: number, rows: string[]) {
  let line = "";
  let used = 0;
  function flush() {
    rows.push(line);
    line = "";
    used = 0;
  }
  function appendGraphemes(part: string) {
    for (const { segment } of graphemes.segment(part)) {
      const cells = widthOf(segment);
      const fits = cells <= width;
      const size = fits ? cells : 1;
      if (used && used + size > width) flush();
      line += fits ? segment : "�";
      used += size;
    }
  }
  for (const { 0: part, 1: nextWord, index } of text.matchAll(
    / +(?=([^ ]+))| +|[^ ]+/gu,
  )) {
    const cells = widthOf(part);
    if (index > 0 && nextWord && used + cells + widthOf(nextWord) > width) {
      flush();
      continue;
    }
    if (used && used + cells > width && part[0] !== " ") flush();
    if (used + cells <= width) {
      line += part;
      used += cells;
      continue;
    }
    appendGraphemes(part);
  }
  rows.push(line);
}
