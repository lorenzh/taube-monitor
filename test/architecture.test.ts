import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const text = readFileSync(
  join(root, "docs", "development", "architecture.md"),
  "utf8",
);

test("the architecture overview names every file in src", () => {
  const missing = readdirSync(join(root, "src"), { recursive: true })
    .map((name) => `src/${String(name).split("\\").join("/")}`)
    .filter((path) => path.endsWith(".ts"))
    .filter((path) => !text.includes(`\`${path}\``));
  expect(missing).toEqual([]);
});

test("every repository path in the architecture overview exists", () => {
  const paths = text.matchAll(/`((?:src|test|plugins|types)\/[^`\s*]+)`/g);
  const missing = Array.from(paths, ([, path]) => path).filter(
    (path) => !existsSync(join(root, path)),
  );
  expect(missing).toEqual([]);
});
