// Inspect a copy of the payload. Only the original integrity-checked tgz moves
// from pack to consumers and publication.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [archive, version, dependency] = process.argv.slice(2);
const integrity = `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}`;
if (process.env.INTEGRITY)
  assert.equal(integrity, process.env.INTEGRITY, "Archive integrity mismatch");

const dir = mkdtempSync(join(tmpdir(), "monitor-check-"));
try {
  const tar = (...args) => execFileSync("tar", args, { encoding: "utf8" });
  const files = tar("-tzf", resolve(archive)).trim().split(/\r?\n/);
  assert(files.includes("package/dist/cli.js"), "Missing bundle");
  assert(!files.some((file) => /\.tsx?$/.test(file)), "TypeScript in payload");
  tar("-xzf", resolve(archive), "-C", dir);
  const pkg = JSON.parse(
    readFileSync(join(dir, "package/package.json"), "utf8"),
  );
  assert.equal(pkg.name, "@losoft/taube-monitor");
  assert.equal(pkg.version, version, "Unexpected release version");
  assert.equal(pkg.type, "module");
  assert.deepEqual(pkg.bin, { "taube-monitor": "dist/cli.js" });
  assert.deepEqual(pkg.engines, { node: ">=22.13" });
  assert.deepEqual(pkg.dependencies, { "@losoft/taube": dependency });
  if (process.env.EXPECTED_HEAD)
    assert.equal(pkg.gitHead, process.env.EXPECTED_HEAD, "Archive commit mismatch");
  const cli = join(dir, "package/dist/cli.js");
  const source = readFileSync(cli, "utf8");
  assert(source.startsWith("#!/usr/bin/env node\n"));
  assert(!source.includes("@losoft/taube/contract"));
  assert.equal(
    execFileSync(process.execPath, [cli, "--version"], {
      encoding: "utf8",
    }).trim(),
    version,
    "Stale bundle",
  );
  console.log(integrity);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
