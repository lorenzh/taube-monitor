import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Build and test tooling may use Bun. All production files and bundled
// dependencies must be runnable without its globals or modules.
function usesBun(source: string) {
  return /\bBun\b|["']bun(?:[:/]|["'])|^#!.*\bbun\b/m.test(source);
}
test("no Bun APIs in production sources or bundled dependencies", () => {
  for (const sample of [
    "Bun.spawn([])",
    'import x from "bun"',
    'require("bun:sqlite")',
  ])
    expect(usesBun(sample)).toBe(true);
  for (const path of readdirSync("src", {
    recursive: true,
    encoding: "utf8",
  })) {
    if (!path.endsWith(".ts")) continue;
    const source = readFileSync(join("src", path), "utf8").replace(
      /^\s*\/\/.*$/gm,
      "",
    );
    expect(usesBun(source), path).toBe(false);
  }
  execFileSync(process.execPath, ["run", "build"]);
  const source = readFileSync("dist/cli.js", "utf8");
  expect(usesBun(source)).toBe(false);
  expect(source).not.toContain("@losoft/taube/contract");
  const imports = new Bun.Transpiler({ loader: "js" }).scanImports(
    source.slice(source.indexOf("\n")),
  );
  for (const { path } of imports) expect(isBuiltin(path), path).toBe(true);
  const output = execFileSync(
    "node",
    ["dist/cli.js", "report", "--json", "examples/watch.ndjson"],
    { encoding: "utf8" },
  );
  expect(JSON.parse(output).total).toBe(3);
});

test("Bun and Node match recorded terminal, theme and version fixtures", async () => {
  const entry = "test/fixtures/node-runtime.ts";
  const dir = mkdtempSync(join(tmpdir(), "node-render-"));
  try {
    execFileSync(process.execPath, [entry]);
    const build = await Bun.build({
      entrypoints: [join(process.cwd(), entry)],
      target: "node",
      outdir: dir,
      naming: "fixture.mjs",
    });
    expect(build.success).toBe(true);
    execFileSync("node", [join(dir, "fixture.mjs")]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
