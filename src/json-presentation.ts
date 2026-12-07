function opensContainer(token: string) {
  return token === "{" || token === "[";
}

function closesContainer(token: string) {
  return token === "}" || token === "]";
}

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
  for (const token of jsonTokens(text)) {
    const opening = opensContainer(token);
    const closing = closesContainer(token);
    const previousOpening = opensContainer(previous);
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

function* jsonTokens(text: string) {
  const tokens = /[{}[\],:"]|[^ \t\r\n{}[\],:"]+/g;
  for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
    if (match[0] !== '"') {
      yield match[0];
      continue;
    }
    let end = tokens.lastIndex;
    while (text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
    tokens.lastIndex = end + 1;
    yield text.slice(match.index, tokens.lastIndex);
  }
}

type Fence = { index: number; indent: string; marker: string; json: boolean };

function openingFence(
  index: number,
  indent: string,
  marker: string,
  info: string,
): Fence | undefined {
  if (marker[0] === "`" && info.includes("`")) return;
  return { index, indent, marker, json: /^[ \t]*json(?:[ \t]|$)/i.test(info) };
}

function formattedFenceBody(lines: string[], opening: Fence, closing: number) {
  if (!opening.json) return;
  const json = formatJson(lines.slice(opening.index + 1, closing).join(""));
  if (json === undefined) return;
  const ending = /\r\n|[\r\n]/.exec(lines[opening.index])?.[0] ?? "\n";
  return (
    opening.indent + json.replaceAll("\n", ending + opening.indent) + ending
  );
}

export function formatJsonFences(text: string): string {
  const lines = text.match(/[^\r\n]+(?:\r\n|[\r\n])?|\r\n|[\r\n]/g);
  if (!lines) return text;

  let opening: Fence | undefined;
  const output: string[] = [];
  let copied = 0;
  for (const [index, line] of lines.entries()) {
    const fence = /^( {0,3})(`{3,}|~{3,})([^\r\n]*)/.exec(line);
    if (!fence) continue;
    const [, indent, marker, info] = fence;
    if (!opening) {
      opening = openingFence(index, indent, marker, info);
      continue;
    }
    if (!marker.startsWith(opening.marker) || !/^[ \t]*$/.test(info)) continue;

    const body = formattedFenceBody(lines, opening, index);
    if (body !== undefined) {
      output.push(lines.slice(copied, opening.index + 1).join(""), body);
      copied = index;
    }
    opening = undefined;
  }
  if (!copied) return text;
  output.push(lines.slice(copied).join(""));
  return output.join("");
}
