// Compare recorded visible output and the selected renderer’s SGR policy
// independently under Bun and Node.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanTranscript } from "../../src/session-presentation.ts";
import {
  clean,
  clip,
  stripAnsi,
  widthOf,
  wrapText,
} from "../../src/terminal-chrome.ts";
import { loadThemes } from "../../src/themes.ts";
import { predatesTimelineVersion } from "../../src/turns.ts";
import { markdownLines } from "../../src/view/markdown.ts";
import { columns, markdownCases } from "./markdown.ts";

for (const { source, plain, color } of markdownCases) {
  assert.deepEqual(markdownLines(source, columns, false), plain, source);
  assert.deepEqual(
    markdownLines(source, columns, true).map(stripAnsi),
    color ?? plain,
    source,
  );
}
const narrowTable = markdownLines(
  "| Key | Val |\n| --- | --- |\n| a | b |",
  9,
  true,
).map(stripAnsi);
assert.deepEqual(narrowTable, ["Key │ Val", "a │ b"]);
assert.deepEqual(markdownLines("`hi`", columns, true), [
  "\x1b[48;5;236;38;5;215mhi\x1b[39;49m\x1b[0m",
]);

assert.deepEqual(
  [
    "界",
    "é",
    "👩‍💻",
    "🇩🇪",
    "👍🏽",
    "⚑",
    "✔️",
    "·",
    "\x1b[31mred\x1b[0m",
    "👨‍👩‍👧‍👦",
    "\u0301",
    "©",
    "☺",
    "⏱",
    "🏳️‍🌈",
    "\t",
  ].map((value) => widthOf(value)),
  [2, 1, 2, 2, 2, 1, 2, 1, 3, 2, 0, 1, 1, 1, 2, 0],
);
assert.deepEqual(wrapText("界👩‍💻é abc", 4), ["界👩‍💻", "é ", "abc"]);
assert.equal(clip("👩‍💻界", 3), "👩‍💻…");
assert.deepEqual(wrapText("👩‍💻é", 1), ["�", "é"]);
assert.equal(clean("\x1b[31mred\x1b[0m\u202e"), "red ");
assert.equal(cleanTranscript("a\t\r\n\x1b[31mb\x1b[0m\u202e"), "a    \nb");
assert.equal(
  cleanTranscript("\x1b]8;;https://example.test\x1b\\Label\x1b]8;;\x1b\\"),
  "Label",
);
assert.deepEqual(markdownLines("## Approach", 8, false), [
  "Approach",
  "--------",
]);
assert.deepEqual(markdownLines("**sample** and *yes*", 30, true), [
  "\x1b[1msample\x1b[22m and \x1b[3myes\x1b[23m\x1b[0m",
]);
assert.deepEqual(markdownLines("**界👩‍💻é**", 4, true), [
  "\x1b[1m界👩‍💻\x1b[0m",
  "\x1b[1mé\x1b[22m\x1b[0m",
]);
assert.deepEqual(markdownLines("[Label](https://example.test)", 40, false), [
  "Label (https://example.test)",
]);
assert(
  !markdownLines("[Label](https://example.test)", 40, true)
    .join("")
    .includes("\x1b]"),
);
assert.deepEqual(markdownLines("a  b\n c", 20, true), ["a  b", " c"]);
assert(
  !/[\p{Cc}\p{Bidi_Control}]/u.test(
    markdownLines("**a** &#x1b;[31m &#x202e;", 40, false).join(""),
  ),
);
assert.deepEqual(
  ["0.4.9", "0.5.0-rc.1", "0.5.0", "0.5.1", "1.0.0", "bad"].map(
    predatesTimelineVersion,
  ),
  [true, true, false, false, false, false],
);
const home = mkdtempSync(join(tmpdir(), "render-"));
try {
  process.env.LOSOFT_TAUBE_HOME = home;
  mkdirSync(join(home, "themes"));
  writeFileSync(
    join(home, "themes/test.yaml"),
    'colors:\n  accent: "#abcdef"\n',
  );
  writeFileSync(
    join(home, "themes/same.json"),
    '{"colors":{"accent":"#abcdef"}}',
  );
  const themes = await loadThemes();
  assert.deepEqual(themes.get("test"), { accent: "#abcdef" });
  assert.deepEqual(themes.get("test"), themes.get("same"));
} finally {
  rmSync(home, { recursive: true, force: true });
}
