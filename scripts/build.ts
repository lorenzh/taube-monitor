// Both npm prepack and the release job build from the effective package.json.
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync } from "node:fs";
import { version } from "../package.json";

const result = await Bun.build({
  entrypoints: ["src/cli.ts"],
  outdir: "dist",
  target: "node",
  format: "esm",
  external: ["@losoft/taube", "@losoft/taube/*"],
});
if (!result.success) throw new AggregateError(result.logs, "CLI build failed");
const file = "dist/cli.js";
if (!readFileSync(file, "utf8").startsWith("#!/usr/bin/env node\n"))
  throw new Error("Missing Node shebang");
chmodSync(file, 0o755);
if (
  execFileSync("node", [file, "--version"], { encoding: "utf8" }).trim() !==
  version
)
  throw new Error("Bundle version differs from package.json");
