import type { Key } from "node:readline";
import { clean, graphemes, widthOf, wrapText } from "./terminal-chrome.ts";

export type ReplyInputAction = "send" | "close" | undefined;

const printable = /^[^\p{Cc}\p{Cs}]+$/u;

// A multi-line draft. Enter sends, Alt+Enter and Ctrl+O add a line, and a
// Return inside a bracketed paste is a newline, never a send.
export function createReplyInput(initial = "") {
  let text = initial;
  let pasting = false;
  let pastedReturn = false;

  function erase() {
    const parts = [...graphemes.segment(text)];
    parts.pop();
    text = parts.map(({ segment }) => segment).join("");
  }

  function pasteKey(input: string | undefined, key: Key) {
    const crlf = key.name === "enter" && pastedReturn;
    pastedReturn = key.name === "return";
    if (crlf) return;
    if (key.name === "return" || key.name === "enter") text += "\n";
    else if (key.name === "tab") text += "\t";
    else if (input && printable.test(input)) text += input;
  }

  function newline(key: Key) {
    if (key.name === "return" || key.name === "enter") return key.meta;
    return key.ctrl && !key.meta && key.name === "o";
  }

  function editKey(input: string | undefined, key: Key): ReplyInputAction {
    if (key.name === "escape") return "close";
    if (newline(key)) text += "\n";
    else if (key.name === "return" || key.name === "enter") return "send";
    else if (key.name === "backspace") erase();
    else if (!key.ctrl && !key.meta && input && printable.test(input))
      text += input;
  }

  return {
    get text() {
      return text;
    },
    get pasting() {
      return pasting;
    },
    key(input: string | undefined, key: Key): ReplyInputAction {
      if (key.name === "paste-start" || key.name === "paste-end") {
        pasting = key.name === "paste-start";
        pastedReturn = false;
        return;
      }
      if (!pasting) return editKey(input, key);
      pasteKey(input, key);
    },
  };
}

// Draft rows for a width, with a cursor after the last character. Long
// drafts keep their last rows in view.
export function draftRows(text: string, width: number, limit: number) {
  const room = Math.max(1, width - 2);
  const rows = text
    .split("\n")
    .flatMap((line) => {
      const shown = clean(line.replaceAll("\t", "  "));
      return shown ? wrapText(shown, room) : [""];
    })
    .map((line, index) => `${index ? "  " : "› "}${line}`);
  const last = rows.length - 1;
  if (widthOf(rows[last]) < width) rows[last] += "▏";
  return rows.slice(-Math.max(1, limit));
}
