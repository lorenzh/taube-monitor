// The release sets the range of the stable Taube dependency. These helpers
// write the range and check the lockfile change that comes with it.

export const taubeName = "@losoft/taube";
export const lockfile = "bun.lock";
const registry = (
  process.env.npm_config_registry ?? "https://registry.npmjs.org"
).replace(/\/$/, "");
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const range = /^~((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
const entry = /("@losoft\/taube"\s*:\s*)"[^"\\]*"/g;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Lock = {
  workspaces: { "": { dependencies: Record<string, string> } };
  packages: Record<string, Json[]>;
};

function isNewer(version: string, than: string) {
  const [a, b] = [version, than].map((value) => value.split(".").map(BigInt));
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index] > b[index];
  }
  return false;
}

// The Taube version of a `~X.Y.Z` dependency, or undefined without one.
export function taubeVersion(manifest: string): string | undefined {
  const value = JSON.parse(manifest).dependencies?.[taubeName];
  if (value === undefined) return;
  const match = typeof value === "string" && range.exec(value);
  if (!match) throw new Error(`Expected ${taubeName} as ~X.Y.Z`);
  return match[1];
}

// Replaces the range and keeps the formatting of the manifest.
export function setTaubeVersion(manifest: string, version: string) {
  if (!stable.test(version)) throw new Error("Expected a stable Taube version");
  if ([...manifest.matchAll(entry)].length !== 1)
    throw new Error(`Expected one ${taubeName} entry`);
  const updated = manifest.replace(entry, `$1"~${version}"`);
  if (taubeVersion(updated) !== version)
    throw new Error(`Expected ${taubeName} in dependencies`);
  return updated;
}

// The version a release moves to: the latest stable Taube when it is newer.
export function releaseTaube(current: string | undefined, latest: string) {
  if (!stable.test(latest)) throw new Error("Expected a stable Taube version");
  return current !== undefined && isNewer(latest, current) ? latest : current;
}

export async function latestTaube(): Promise<string> {
  const response = await fetch(
    `${registry}/${taubeName.replace("/", "%2F")}/latest`,
    { headers: { accept: "application/json" } },
  );
  if (!response.ok)
    throw new Error(`The npm registry answered ${response.status}`);
  const { version } = (await response.json()) as { version?: unknown };
  if (typeof version !== "string" || !stable.test(version))
    throw new Error("Expected a stable version on the latest tag");
  return version;
}

// bun.lock is JSON with trailing commas.
function parseLock(source: string): Lock {
  return JSON.parse(source.replace(/,(\s*[}\]])/g, "$1"));
}

// The entries a Taube package can bring in: itself and its dependencies,
// hoisted or nested under their parent.
function dependencyKeys(packages: Lock["packages"], key: string) {
  const meta = packages[key].find(
    (part) => part !== null && typeof part === "object",
  ) as { [key: string]: Json } | undefined;
  return ["dependencies", "optionalDependencies"]
    .flatMap((field) => Object.keys(meta?.[field] ?? {}))
    .flatMap((name) => [`${key}/${name}`, name])
    .filter((candidate) => candidate in packages);
}

function reach(packages: Lock["packages"], roots: string[]) {
  const seen = new Set<string>();
  const queue = roots.filter((key) => key in packages);
  for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
    if (seen.has(key)) continue;
    seen.add(key);
    queue.push(...dependencyKeys(packages, key));
  }
  return seen;
}

// Fails unless the lockfile differs from the base only by the new Taube
// release and by packages that a Taube package depends on. The checks in CI
// install from the lockfile, which ties each entry to the registry.
export function verifyLock(base: string, head: string, version: string) {
  const [before, after] = [parseLock(base), parseLock(head)];
  const same = (a: Json | undefined, b: Json | undefined) =>
    JSON.stringify(a) === JSON.stringify(b);
  const error = new Error(
    `${lockfile} must change only for ${taubeName} ${version}`,
  );
  if (after.workspaces[""].dependencies[taubeName] !== `~${version}`)
    throw error;
  if (after.packages[taubeName]?.[0] !== `${taubeName}@${version}`) throw error;
  const rest = (lock: Lock) => {
    const copy = structuredClone(lock) as Lock;
    copy.workspaces[""].dependencies[taubeName] = "";
    copy.packages = {};
    return copy as unknown as Json;
  };
  if (!same(rest(before), rest(after))) throw error;
  const roots = Object.keys({ ...before.packages, ...after.packages }).filter(
    (key) => /^@losoft\/taube(?:-[^/]+)?$/.test(key),
  );
  const allowed = new Set([
    ...reach(before.packages, roots),
    ...reach(after.packages, roots),
  ]);
  for (const key of new Set([
    ...Object.keys(before.packages),
    ...Object.keys(after.packages),
  ])) {
    if (same(before.packages[key], after.packages[key])) continue;
    if (key !== taubeName && roots.includes(key)) throw error;
    if (!allowed.has(key)) throw error;
  }
}
