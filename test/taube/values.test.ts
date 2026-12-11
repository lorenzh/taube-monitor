import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sessionStatuses } from "@losoft/taube/contract";
import {
  isObject,
  isSessionStatus,
  knownEventTypes,
  knownStatuses,
  parseEventType,
  parseStatus,
  stringOr,
} from "../../src/taube/values.ts";

const root = join(import.meta.dir, "..", "..");
const source = "src/taube/values.ts";
const copy = "plugins/taube-monitor/hooks/taube-values.ts";

test("the plugin keeps a byte-identical copy of the shared Taube values", () => {
  const original = readFileSync(join(root, source));
  const duplicate = readFileSync(join(root, copy));
  if (!original.equals(duplicate))
    throw new Error(
      `${copy} differs from ${source}. Copy ${source} over ${copy}: cp ${source} ${copy}`,
    );
});

test("the shared module has only type imports so that both copies load anywhere", () => {
  const imports = readFileSync(join(root, source), "utf8")
    .split("\n")
    .filter((line) => /^\s*(import|export\s.*\sfrom)\b/.test(line));
  expect(imports).toEqual([
    'import type { SessionEvent, SessionStatus } from "@losoft/taube/contract";',
  ]);
});

test("the known statuses are the statuses of the pinned contract, queued first", () => {
  expect([...knownStatuses]).toEqual([...sessionStatuses]);
  expect(knownStatuses[0]).toBe("queued");
});

test.each([
  ["queued", { kind: "known", value: "queued" }],
  ["interrupted", { kind: "known", value: "interrupted" }],
  ["paused", { kind: "unknown", raw: "paused" }],
  ["", { kind: "unknown", raw: "" }],
  ["Running", { kind: "unknown", raw: "Running" }],
  [undefined, undefined],
  [null, undefined],
  [3, undefined],
  [{}, undefined],
])("parseStatus(%p)", (value, expected) => {
  expect<unknown>(parseStatus(value)).toEqual(expected);
  expect(isSessionStatus(value)).toBe(expected !== undefined);
});

test.each([
  ["snapshot", { kind: "known", value: "snapshot" }],
  ["status", { kind: "known", value: "status" }],
  ["heartbeat", { kind: "unknown", raw: "heartbeat" }],
  [undefined, undefined],
  [1, undefined],
])("parseEventType(%p)", (value, expected) => {
  expect<unknown>(parseEventType(value)).toEqual(expected);
});

test("the known event types are the types of the contract's watch events", () => {
  expect([...knownEventTypes]).toEqual(["snapshot", "status"]);
});

test("stringOr returns the string or the default and never throws", () => {
  expect(stringOr("a", "")).toBe("a");
  expect(stringOr(undefined, "")).toBe("");
  expect(stringOr(null, undefined)).toBeUndefined();
  expect(stringOr(4, "fallback")).toBe("fallback");
});

test("isObject accepts plain records only", () => {
  expect(isObject({})).toBe(true);
  for (const value of [null, undefined, [], "x", 1]) {
    expect(isObject(value)).toBe(false);
  }
});
