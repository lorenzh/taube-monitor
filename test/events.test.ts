import { expect, test } from "bun:test";
import { Readable } from "node:stream";
import { InvalidEventError, readEvents } from "../src/events.ts";

test.each([
  ["invalid JSON", Buffer.from("{")],
  ["invalid UTF-8", Buffer.from([0xff])],
  ["non-object", Buffer.from("[]")],
  ["missing type", Buffer.from("{}")],
  ["numeric type", Buffer.from('{"type":1}')],
  ["empty type", Buffer.from('{"type":""}')],
  ["whitespace type", Buffer.from('{"type":" "}')],
  ["missing sessions", Buffer.from('{"type":"snapshot"}')],
  ["invalid sessions", Buffer.from('{"type":"snapshot","sessions":{}}')],
  [
    "invalid snapshot entry",
    Buffer.from('{"type":"snapshot","sessions":[{}]}'),
  ],
  ["invalid status session", Buffer.from('{"type":"status","session":{}}')],
])("skip mode rejects %s on physical line four", async (_, invalid) => {
  const input = Readable.from([
    Buffer.from('{"type":"snapshot","sessions":[]}\n{"type":"heartbeat"}\n\n'),
    invalid,
  ]);
  const events = readEvents(input, (session) => session, {
    unknownTypes: "skip",
  });
  expect((await events.next()).value).toEqual({
    type: "snapshot",
    sessions: [],
  });
  await expect(events.next()).rejects.toThrow(new InvalidEventError(4));
});

test("the report guide documents unknown watch line handling", async () => {
  const guide = await Bun.file(
    new URL("../docs/terminal-monitor.md", import.meta.url),
  ).text();
  expect(guide.split("## Export a report")[1]).toContain(
    "The live monitor ignores Taube watch lines of unknown types; report mode rejects them.",
  );
});
