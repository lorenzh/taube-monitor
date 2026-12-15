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
  return (
    "  ".repeat(lists.length) +
    (lists[index] < 0 ? bullet : `${lists[index]++}.`) +
    " "
  );
}

function inlineRows(
  token: Token,
  prefix: string,
  heading: boolean,
  colors: boolean,
): Span[][] {
  const row = inline(token.children ?? []);
  const lead = { text: prefix };
  if (!heading) return [[lead, ...row]];
  const length = widthOf(row.map((span) => span.text).join(""));
  return [
    [lead, { text: "", style: "heading_open" }, ...row],
    [{ text: (colors ? "─" : "-").repeat(length), style: "dim" }],
  ];
}

function blocks(tokens: Token[], colors: boolean) {
  const rows: Span[][] = [];
  const lists: number[] = [];
  let prefix = "";
  let quote = "";
  let heading = false;
  let cells: Span[] | undefined;
  for (const token of tokens) {
    block(token);
  }
  function appendInline(token: Token) {
    if (cells) {
      if (cells.length) cells.push({ text: colors ? " │ " : " | " });
      else rows.push(cells);
      cells.push(...inline(token.children ?? []));
    } else rows.push(...inlineRows(token, quote + prefix, heading, colors));
  }
  function block(token: Token) {
    switch (token.type) {
      case "heading_open":
        heading = true;
        break;
      case "heading_close":
        heading = false;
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
      case "tr_open":
        cells = [];
        break;
      case "tr_close":
        cells = undefined;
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
        rows.push([{ text: colors ? "───" : "---" }]);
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
  if (!changes.size || lines.join("") !== text.replaceAll("\n", ""))
    return lines;
  return applyStyles(text, lines, changes);
}

function applyStyles(
  text: string,
  lines: string[],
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
  return lines.map((line) => {
    if (text[offset] === "\n") offset++;
    let out = [...active.values()].join("");
    for (let i = 0; i <= line.length; i++) {
      for (const change of changes.get(offset) ?? []) {
        out += update(change);
      }
      changes.delete(offset);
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
    const rows = blocks(parser.parse(text, {}), colors);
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
