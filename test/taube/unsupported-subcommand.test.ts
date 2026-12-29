import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { unsupportedSubcommand } from "../../src/taube/unsupported-subcommand.ts";

const root = join(import.meta.dir, "..", "..");
const helper = "src/taube/unsupported-subcommand.ts";

test("recognizes an old CLI for stop and for turns", () => {
  expect(
    unsupportedSubcommand("Unknown subcommand 'stop' (synthetic)", "stop"),
  ).toBe(true);
  expect(
    unsupportedSubcommand("Usage: taube sessions [--mine|--all]", "stop"),
  ).toBe(true);
  expect(unsupportedSubcommand("Usage: taube sessions stop <id>", "stop")).toBe(
    false,
  );
  expect(
    unsupportedSubcommand("Unknown subcommand 'turns' in /example", "turns"),
  ).toBe(true);
  expect(
    unsupportedSubcommand("Usage: taube sessions [--mine|--all]", "turns"),
  ).toBe(true);
  expect(
    unsupportedSubcommand("Usage: taube sessions turns <id>", "turns"),
  ).toBe(false);
  expect(unsupportedSubcommand("Could not read /example", "turns")).toBe(false);
  expect(unsupportedSubcommand(undefined, "stop")).toBeUndefined();
});

// The check for an old CLI lived twice, in src/session-stop.ts and
// src/turns.ts, and the copies drifted apart. Every "unrecognized" spelling
// of that check belongs in the shared helper.
test("only the shared helper holds the old-CLI subcommand patterns", () => {
  const copies = readdirSync(join(root, "src"), { recursive: true })
    .map((name) => `src/${String(name).split("\\").join("/")}`)
    .filter((path) => path.endsWith(".ts") && path !== helper)
    .filter((path) =>
      /unrecogni\[sz\]ed/.test(readFileSync(join(root, path), "utf8")),
    );
  expect(copies).toEqual([]);
});
