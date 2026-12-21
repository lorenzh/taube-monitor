// Render Markdown tokens as terminal text. Only this renderer introduces SGR,
// never the input, HTML, link destinations or decoded character references.
import MarkdownIt, { type Token } from "markdown-it";
import { cleanTranscript, transcriptText } from "../session-presentation.ts";
import { widthOf, wrapText } from "../terminal-chrome.ts";

const parser = new MarkdownIt();
// Display even non-web destinations as literal text. Never emit OSC links.
parser.validateLink = () => true;
const styles: Record<string, [string, string]> = {
  strong: ["1", "22"],
  em: ["3", "23"],
  s: ["9", "29"],
  link: ["34;4", "24;39"],
  code: ["48;5;236;38;5;215", "39;49"],
  heading: ["1;36", "0"],
  dim: ["2", "22"],
};

type Span = { text: string; style?: string };

function inline(tokens: Token[]) {
  const spans: Span[] = [];
  let href = "";
  for (const token of tokens) {
    const { type, content } = token;
    const style = type.replace(/_(?:open|close)$/, "");
    if (type === "link_open") href = token.attrGet("href") ?? "";
    if (type === "softbreak") spans.push({ text: " " });
    else if (type === "hardbreak") spans.push({ text: "\n" });
    else if (type === "code_inline")
      spans.push({ text: content, style: "code" });
    else if (Object.hasOwn(styles, style))
      spans.push({ text: "", style: type });
    else spans.push({ text: content });
    if (type === "link_close") spans.push({ text: ` (${href})`, style: "dim" });
  }
  return spans;
}

function codeRows(token: Token, colors: boolean): Span[][] {
  const rows: Span[][] = [];
  rows.push([
    {
      text: (colors ? "┌─" : "+-") + (token.info ? ` ${token.info}` : ""),
      style: "dim",
    },
  ]);
  for (const line of token.content.replace(/\n$/, "").split("\n"))
    rows.push([{ text: colors ? "│ " : "| ", style: "dim" }, { text: line }]);
  rows.push([{ text: colors ? "└─" : "+-", style: "dim" }]);

  return rows;
}

function listPrefix(lists: number[], colors: boolean) {
  const index = lists.length - 1;
  const bullet = colors ? "•" : "*";
  const label = lists[index] < 0 ? bullet : `${lists[index]++}.`;
  // Each enclosing list reserves its indentation and marker. A longer
  // ordered marker grows to the right of that fixed indent.
  const parents = lists
    .slice(0, index)
    .reduce((n, item) => n + (item < 0 ? 4 : 6), 0);
  const indent = parents + (lists[index] < 0 ? 2 : 3);
  return `${" ".repeat(indent)}${label} `;
}

function spanWidth(spans: Span[]) {
  return widthOf(spans.map((span) => span.text).join(""));
}

function inlineRows(
  token: Token,
  prefix: string,
  heading: string,
  colors: boolean,
): Span[][] {
  const row = inline(token.children ?? []);
  const lead = { text: prefix };
  if (!heading) return [[lead, ...row]];
  const title = [lead, { text: "", style: "heading_open" }, ...row];
  if (heading !== "h1" && heading !== "h2") return [title];
  const rules = colors ? ["═", "─"] : ["=", "-"];
  const rule = rules[heading === "h1" ? 0 : 1];
  return [title, [{ text: rule.repeat(spanWidth(row)), style: "dim" }]];
}

function tableRows(table: Span[][][], colors: boolean, width: number) {
  const widths: number[] = [];
  for (const cells of table)
    cells.forEach((cell, i) => {
      widths[i] = Math.max(widths[i] ?? 3, spanWidth(cell));
    });
  const bar = colors ? "│" : "|";
  // A wide cell should not add padding to every row on a narrow terminal.
  if (widths.reduce((length, w) => length + w + 3, 1) > width) {
    return table.map((row) =>
      row.flatMap((cell, i) => (i ? [{ text: ` ${bar} ` }, ...cell] : cell)),
    );
  }
  function border(shape: string) {
    const [left, cross, right, line] = colors ? shape : "+++-";
    return [
      {
        text: left + widths.map((w) => line.repeat(w + 2)).join(cross) + right,
        style: "dim",
      },
    ];
  }
  const rows: Span[][] = [border("┌┬┐─")];
  const edge = { text: bar, style: "dim" };
  for (const cells of table) {
    const row: Span[] = [edge];
    cells.forEach((cell, i) => {
      row.push(
        { text: " " },
        ...cell,
        { text: " ".repeat(widths[i] - spanWidth(cell) + 1) },
        edge,
      );
    });
    rows.push(row);
    if (rows.length === 2) rows.push(border("├┼┤─"));
  }
  rows.push(border("└┴┘─"));
  return rows;
}

const spacedBlocks = new Set([
  "paragraph_open",
  "heading_open",
  "blockquote_open",
  "code_block",
  "fence",
  "table_open",
  "hr",
]);

function blocks(tokens: Token[], colors: boolean, width: number) {
  const rows: Span[][] = [];
  const lists: number[] = [];
  let prefix = "";
  let quote = "";
  let heading = "";
  let table: Span[][][] | undefined;
  let previous = "";
  for (const token of tokens) {
    if (rows.length && token.level === 0 && spacedBlocks.has(token.type))
      rows.push([]);
    else if (previous === "paragraph_close" && token.type === "paragraph_open")
      rows.push([{ text: quote.trimEnd() }]);
    block(token);
    previous = token.type;
  }
  function appendInline(token: Token) {
    if (table) table.at(-1)?.push(inline(token.children ?? []));
    else rows.push(...inlineRows(token, quote + prefix, heading, colors));
  }
  function block(token: Token) {
    switch (token.type) {
      case "heading_open":
        heading = token.tag;
        break;
      case "heading_close":
        heading = "";
        break;
      case "blockquote_open":
        quote += colors ? "│ " : "| ";
        break;
      case "blockquote_close":
        quote = quote.slice(2);
        break;
      case "ordered_list_open":
        lists.push(Number(token.attrGet("start") ?? 1));
        break;
      case "bullet_list_open":
        lists.push(-1);
        break;
      case "ordered_list_close":
      case "bullet_list_close":
        lists.pop();
        break;
      case "list_item_open":
        prefix = listPrefix(lists, colors);
        break;
      case "table_open":
        table = [];
        break;
      case "tr_open":
        table?.push([]);
        break;
      case "table_close":
        rows.push(...tableRows(table ?? [], colors, width));
        table = undefined;
        break;
      case "inline":
        appendInline(token);
        prefix = "";
        break;
      case "code_block":
      case "fence":
        rows.push(...codeRows(token, colors));
        break;
      case "hr":
        rows.push([{ text: (colors ? "─" : "-").repeat(width), style: "dim" }]);
        break;
    }
  }
  return rows;
}

// Wrap the visible graphemes first, then replay style changes at text offsets.
// End each styled row with a reset so frame padding never inherits a style.
function styledRows(spans: Span[], width: number, colors: boolean) {
  const changes = new Map<number, string[]>();
  let text = "";
  function change(style: string) {
    const at = changes.get(text.length) ?? [];
    at.push(style);
    changes.set(text.length, at);
  }
  for (const span of spans) {
    if (span.style && colors) change(span.style);
    text += cleanTranscript(span.text);
    if (span.style && colors && styles[span.style])
      change(`${span.style}_close`);
  }
  const lines = wrapText(text, width);
  if (!changes.size) return lines;
  const starts = wrappedRowStarts(text, lines);
  return starts ? applyStyles(lines, starts, changes) : lines;
}

function wrappedRowStarts(text: string, lines: string[]) {
  const starts: number[] = [];
  let end = 0;
  for (const line of lines) {
    if (text[end] === "\n") end++;
    // Soft wraps can omit a run of ASCII spaces between visible rows.
    if (line && !line.startsWith(" ")) {
      while (text[end] === " ") end++;
    }
    if (!text.startsWith(line, end)) return undefined;
    starts.push(end);
    end += line.length;
  }
  return starts;
}

function applyStyles(
  lines: string[],
  starts: number[],
  changes: Map<number, string[]>,
) {
  const active = new Map<string, string>();
  let offset = 0;
  function update(change: string) {
    const name = change.replace(/_(?:open|close)$/, "");
    const close = change.endsWith("_close");
    const sgr = `\x1b[${styles[name][Number(close)]}m`;
    if (close) active.delete(name);
    else active.set(name, sgr);
    return sgr;
  }
  function applyChanges() {
    const sgr = (changes.get(offset) ?? []).map(update).join("");
    changes.delete(offset);
    return sgr;
  }
  return lines.map((line, row) => {
    for (; offset < starts[row]; offset++) applyChanges();
    let out = [...active.values()].join("");
    for (let i = 0; i <= line.length; i++) {
      out += applyChanges();
      if (i < line.length) {
        out += line[i];
        offset++;
      }
    }
    return out === line ? line : `${out}\x1b[0m`;
  });
}

export function markdownLines(value: string, width: number, colors: boolean) {
  const text = cleanTranscript(value);
  try {
    const rows = blocks(parser.parse(text, {}), colors, width);
    const visible = rows
      .flat()
      .map((span) => span.text)
      .join("");
    // Soft breaks alone must not flatten a plain transcript or its indentation.
    if (!visible || visible.replace(/\s/gu, "") === text.replace(/\s/gu, ""))
      return transcriptText(text, width);
    return rows.flatMap((row) => styledRows(row, width, colors));
  } catch {
    return transcriptText(text, width);
  }
}
