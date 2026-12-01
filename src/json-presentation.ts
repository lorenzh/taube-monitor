export function formatJson(text: string): string | undefined {
  if (!/^[ \t\r\n]*(?:\{|\[)/.test(text)) return;
  try {
    JSON.parse(text);
  } catch {
    return;
  }

  // Use the original tokens so duplicate keys, escapes, and numbers survive.
  const rows: string[] = [];
  let line = "";
  let depth = 0;
  let previous = "";
  const tokens = /[{}[\],:"]|[^ \t\r\n{}[\],:"]+/g;
  for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
    let token = match[0];
    if (token === '"') {
      let end = tokens.lastIndex;
      while (text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      tokens.lastIndex = end + 1;
      token = text.slice(match.index, tokens.lastIndex);
    }
    const opening = token === "{" || token === "[";
    const closing = token === "}" || token === "]";
    const previousOpening = previous === "{" || previous === "[";
    if (closing) depth--;
    if (
      (closing && !previousOpening) ||
      (!closing && previousOpening) ||
      previous === ","
    ) {
      rows.push(line);
      // Bound the display width for deeply nested agent output.
      line = "  ".repeat(Math.min(depth, 40));
    }
    line += token === ":" ? ": " : token;
    if (opening) depth++;
    previous = token;
  }
  rows.push(line);
  return rows.join("\n");
}

export function formatJsonFences(text: string): string {
  const lines = text.match(/[^\r\n]+(?:\r\n|[\r\n])?|\r\n|[\r\n]/g);
  if (!lines) return text;

  let opening:
    | { index: number; indent: string; marker: string; json: boolean }
    | undefined;
  const output: string[] = [];
  let copied = 0;
  for (const [index, line] of lines.entries()) {
    const fence = /^( {0,3})(`{3,}|~{3,})([^\r\n]*)/.exec(line);
    if (!fence) continue;
    const [, indent, marker, info] = fence;
    if (!opening) {
      if (marker[0] === "`" && info.includes("`")) continue;
      opening = {
        index,
        indent,
        marker,
        json: /^[ \t]*json(?:[ \t]|$)/i.test(info),
      };
      continue;
    }
    if (!marker.startsWith(opening.marker) || !/^[ \t]*$/.test(info)) continue;

    if (opening.json) {
      const json = formatJson(lines.slice(opening.index + 1, index).join(""));
      if (json !== undefined) {
        const ending = /\r\n|[\r\n]/.exec(lines[opening.index])?.[0] ?? "\n";
        output.push(
          lines.slice(copied, opening.index + 1).join(""),
          opening.indent +
            json.replaceAll("\n", ending + opening.indent) +
            ending,
        );
        copied = index;
      }
    }
    opening = undefined;
  }
  if (!copied) return text;
  output.push(lines.slice(copied).join(""));
  return output.join("");
}
