import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { duration } from "../../src/shared/time-format.ts";

const root = join(import.meta.dir, "..", "..");
const helper = "src/shared/time-format.ts";

test("elapsed durations floor to seconds and switch to hours", () => {
  expect(duration(0)).toBe("0s");
  expect(duration(1500)).toBe("1s");
  expect(duration(65_000)).toBe("1m 5s");
  expect(duration(3_600_000)).toBe("1h 0m");
  expect(duration(7_325_000)).toBe("2h 2m");
  expect(duration(-1)).toBe("—");
  expect(duration(Number.NaN)).toBe("—");
});

test("clock durations pad seconds and never show hours", () => {
  expect(duration(65_000, "clock")).toBe("1m 05s");
  expect(duration(3_661_000, "clock")).toBe("61m 01s");
  expect(duration(59_999, "clock")).toBe("59s");
  expect(duration(-1, "clock")).toBe("—");
  expect(duration(Number.POSITIVE_INFINITY, "clock")).toBe("—");
});

test("rounded durations round to the nearest second and skip non-numbers", () => {
  expect(duration(500, "rounded")).toBe("1s");
  expect(duration(59_500, "rounded")).toBe("1m 00s");
  expect(duration(3_599_999, "rounded")).toBe("60m 00s");
  expect(duration(-1000, "rounded")).toBe("-1s");
  expect(duration(Number.NaN, "rounded")).toBe("NaNm NaNs");
  expect(duration(Number.POSITIVE_INFINITY, "rounded")).toBe("Infinitym NaNs");
  expect(duration("5", "rounded")).toBe("");
  expect(duration(undefined, "rounded")).toBe("");
});

// `duration` was defined three times (session-presentation, timeline and the
// workflow journal). A new definition outside the shared module is a copy.
test("only src/shared/time-format.ts defines a duration helper", () => {
  const definition =
    /\b(?:function\s+duration\s*\(|(?:const|let|var)\s+duration\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>))/;
  const copies = readdirSync(join(root, "src"), { recursive: true })
    .map((name) => `src/${String(name).split("\\").join("/")}`)
    .filter((path) => path.endsWith(".ts") && path !== helper)
    .filter((path) => definition.test(readFileSync(join(root, path), "utf8")));
  expect(copies).toEqual([]);
});
