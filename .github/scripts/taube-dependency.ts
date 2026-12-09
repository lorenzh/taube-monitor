// `main` depends on the nightly Taube build (`next`). A stable release pins
// the latest stable Taube in the packed manifest, so that users never get a
// nightly build. Run: bun .github/scripts/taube-dependency.ts package.json
import { readFileSync, writeFileSync } from "node:fs";

const taubeName = "@losoft/taube";
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const entry = /("@losoft\/taube"\s*:\s*)"([^"\\]*)"/g;

// Replaces the `next` dependency with `~version` and keeps the formatting.
export function pinTaube(manifest: string, version: string) {
  if (!stable.test(version)) throw new Error("Expected a stable Taube version");
  const entries = [...manifest.matchAll(entry)];
  if (entries.length !== 1 || entries[0][2] !== "next")
    throw new Error(`Expected one ${taubeName} dependency on next`);
  const updated = manifest.replace(entry, `$1"~${version}"`);
  if (JSON.parse(updated).dependencies?.[taubeName] !== `~${version}`)
    throw new Error(`Expected ${taubeName} in dependencies`);
  return updated;
}

export async function latestTaube(
  registry = process.env.npm_config_registry ?? "https://registry.npmjs.org",
): Promise<string> {
  const response = await fetch(
    `${registry.replace(/\/$/, "")}/${taubeName.replace("/", "%2F")}/latest`,
    { headers: { accept: "application/json" } },
  );
  if (!response.ok)
    throw new Error(`The npm registry answered ${response.status}`);
  const { version } = (await response.json()) as { version?: unknown };
  if (typeof version !== "string" || !stable.test(version))
    throw new Error("Expected a stable version on the latest tag");
  return version;
}

if (import.meta.main) {
  const [path] = process.argv.slice(2);
  if (!path) throw new Error("Usage: taube-dependency.ts PACKAGE_JSON");
  const version = await latestTaube();
  writeFileSync(path, pinTaube(readFileSync(path, "utf8"), version));
  console.log(version);
}
