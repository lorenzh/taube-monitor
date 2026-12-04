import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const name = "@losoft/taube-monitor";
const registry = "https://registry.npmjs.org";
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// Builds from merged pull requests, published under the next dist-tag.
export const prerelease =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-next\.(0|[1-9]\d*)$/;

interface RegistryPackage {
  versions: Record<string, { dist: { integrity: string }; gitHead?: string }>;
  "dist-tags": { latest?: string; next?: string };
}

export function publishTag(
  version: string,
  integrity: string,
  pkg: RegistryPackage | undefined,
) {
  const next = prerelease.test(version);
  if (!next && !stable.test(version))
    throw new Error("Expected a stable or next package version");
  const published = pkg?.versions[version];
  if (published) {
    if (published.dist.integrity !== integrity) {
      throw new Error(`Published ${name}@${version} has different integrity`);
    }
    return undefined;
  }
  if (next) return "next";
  const latest = pkg?.["dist-tags"].latest;
  if (latest && !stable.test(latest))
    throw new Error(`Unexpected latest tag: ${latest}`);
  return latest && version.localeCompare(latest, "en", { numeric: true }) < 0
    ? "backfill"
    : "latest";
}

export async function publishedNextHead(lookup = registryPackage) {
  const pkg = await lookup();
  const next = pkg?.["dist-tags"].next;
  return next ? pkg.versions[next]?.gitHead : undefined;
}

async function registryPackage(
  signal = AbortSignal.timeout(15_000),
): Promise<RegistryPackage | undefined> {
  const response = await fetch(`${registry}/${name.replace("/", "%2F")}`, {
    cache: "no-store",
    signal,
  });
  if (response.status === 404) return undefined;
  if (!response.ok)
    throw new Error(`Registry returned HTTP ${response.status}`);
  return response.json() as Promise<RegistryPackage>;
}

// The public registry may accept a publish before validation makes it visible.
export async function confirmPublication(
  version: string,
  integrity: string,
  lookup = registryPackage,
  timeoutMs = 10 * 60_000,
  intervalMs = 5_000,
) {
  const deadline = Date.now() + timeoutMs;
  let remaining = timeoutMs;
  while (remaining > 0) {
    const signal = AbortSignal.timeout(Math.min(remaining, 15_000));
    const pkg = await lookup(signal).catch((error) => {
      console.warn(`Registry lookup failed: ${error.message}`);
      return undefined;
    });
    if (pkg?.versions[version]) {
      publishTag(version, integrity, pkg);
      return;
    }
    await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
    remaining = deadline - Date.now();
  }
  throw new Error(`Timed out confirming ${name}@${version}. Rerun this job.`);
}

async function publish() {
  const archive = "taube-monitor.tgz";
  const integrity = `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}`;
  if (integrity !== process.env.INTEGRITY)
    throw new Error("Artifact integrity mismatch");
  const manifest = JSON.parse(
    execFileSync("tar", ["-xOzf", archive, "package/package.json"], {
      encoding: "utf8",
    }),
  );
  if (
    manifest.name !== name ||
    manifest.private === true ||
    typeof manifest.version !== "string"
  ) {
    throw new Error(`Expected the public package ${name}`);
  }
  if (
    process.env.EXPECTED_VERSION &&
    manifest.version !== process.env.EXPECTED_VERSION
  ) {
    throw new Error("Artifact version differs from the release version");
  }
  const tag = publishTag(manifest.version, integrity, await registryPackage());
  if (!tag) {
    console.log(`Verified existing ${name}@${manifest.version}`);
    return manifest.version;
  }
  execFileSync(
    "npm",
    [
      "publish",
      archive,
      "--ignore-scripts",
      "--access=public",
      "--provenance",
      `--registry=${registry}`,
      `--tag=${tag}`,
    ],
    { stdio: "inherit" },
  );
  await confirmPublication(manifest.version, integrity);
  return manifest.version;
}

if (import.meta.main) {
  const version = await publish();
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
}
