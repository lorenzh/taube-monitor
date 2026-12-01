// Use terminal palette roles so text and focus follow the user's theme.
const tones = {
  edge: "2",
  title: "1",
  selected: "7",
  running: "36",
  completed: "32",
  failed: "31",
  interrupted: "33",
};
type Tone = keyof typeof tones;

export function paint(text: string, tone: Tone) {
  return process.env.NO_COLOR === undefined && text
    ? `\x1b[${tones[tone]}m${text}\x1b[0m`
    : text;
}

export function clean(value: string) {
  return Bun.stripANSI(value).replace(
    /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu,
    " ",
  );
}

export const graphemes = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});
export const widthOf = Bun.stringWidth;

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
    return paint(clip(badge ? `${title} · ${badge}` : title, width), "title");
  return (
    paint(left, "edge") +
    paint(title, "title") +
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

export function selectionMarker(selected: boolean) {
  return selected ? "› " : "  ";
}

export function selectedRow(text: string, selected: boolean) {
  return selected ? paint(text, "selected") : text;
}

export function footerLine(text: string, width: number) {
  return pad(clip(text, width), width);
}

// Preserve whitespace, including empty paragraphs and indentation. Prefer a
// word boundary, then wrap an oversized word at terminal grapheme boundaries.
export function wrapText(value: string, width: number) {
  const rows: string[] = [];
  for (const text of value.split("\n")) {
    if (widthOf(text) <= width) {
      rows.push(text);
      continue;
    }
    let line = "";
    let used = 0;
    for (const [part] of text.matchAll(/ +|[^ ]+/gu)) {
      const cells = widthOf(part);
      if (used && used + cells > width && part[0] !== " ") {
        rows.push(line);
        line = "";
        used = 0;
      }
      if (used + cells <= width) {
        line += part;
        used += cells;
        continue;
      }
      for (const { segment } of graphemes.segment(part)) {
        const cells = widthOf(segment);
        const glyph = cells <= width ? segment : "�";
        const size = cells <= width ? cells : 1;
        if (used && used + size > width) {
          rows.push(line);
          line = "";
          used = 0;
        }
        line += glyph;
        used += size;
      }
    }
    rows.push(line);
  }
  return rows;
}
