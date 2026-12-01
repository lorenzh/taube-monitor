import { expect, test } from "bun:test";
import { formatJson, formatJsonFences } from "../src/json-presentation.ts";

test("formats standalone JSON without rewriting tokens", () => {
  const source = String.raw` { "2" : 9007199254740993, "1":-0,"2":[{},[],1.00E-007,"\u0041 \/ \" \\" ] } `;
  expect(formatJson(source)).toBe(String.raw`{
  "2": 9007199254740993,
  "1": -0,
  "2": [
    {},
    [],
    1.00E-007,
    "\u0041 \/ \" \\"
  ]
}`);
  expect(formatJson("[ true, null, false ]")).toBe(
    "[\n  true,\n  null,\n  false\n]",
  );
  for (const value of [
    "42",
    '"example"',
    "true",
    "null",
    "[1,",
    "{} then []",
    "{a: 1}",
  ])
    expect(formatJson(value)).toBeUndefined();
});

test("formats only complete JSON in closed JSON fences", () => {
  const valid = '  ~~~ JSON\r\n  {"example":-0}\r\n  ~~~~  \r\n';
  const invalid = '```json\n{"partial":\n```\n';
  const longer = '````text\n```json\n{"example":1}\n```\n````\n';
  const other = '```js\n{"example":2}\n```\n';
  const unclosed = '```json\n{"example":3}\n';
  expect(formatJsonFences(valid + invalid + longer + other + unclosed)).toBe(
    '  ~~~ JSON\r\n  {\r\n    "example": -0\r\n  }\r\n  ~~~~  \r\n' +
      invalid +
      longer +
      other +
      unclosed,
  );
});

test("keeps long escaped strings intact", () => {
  const value = `"${String.raw`\"\\\u0041`.repeat(200_000)}"`;
  expect(formatJson(`[${value}]`)).toBe(`[\n  ${value}\n]`);
});
