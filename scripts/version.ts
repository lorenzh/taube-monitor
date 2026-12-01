import { lstatSync, readFileSync, writeFileSync } from "node:fs";

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
type Version = [bigint, bigint, bigint];

function parseVersion(value: string): Version {
  const match = stableVersion.exec(value);
  if (!match || match[0] !== value) {
    throw new Error(`Expected X.Y.Z, found ${JSON.stringify(value)}`);
  }
  return [BigInt(match[1]), BigInt(match[2]), BigInt(match[3])];
}

export function patchVersion(base: string): string {
  const [major, minor, patch] = parseVersion(base);
  return `${major}.${minor}.${patch + 1n}`;
}

function locateVersion(source: string) {
  JSON.parse(source);
  let depth = 0;
  let version: { text: string; start: number; end: number } | undefined;

  // Scan JSON strings and delimiters so nested properties and string contents
  // are skipped while the original formatting stays intact.
  for (const token of source.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]]/g)) {
    if (token[0] === "{" || token[0] === "[") {
      depth++;
    } else if (token[0] === "}" || token[0] === "]") {
      depth--;
    } else if (depth === 1 && JSON.parse(token[0]) === "version") {
      const keyEnd = token.index + token[0].length;
      const value = /^(\s*:\s*)("(?:[^"\\]|\\.)*")?/.exec(source.slice(keyEnd));
      if (!value) {
        continue;
      }
      if (version || !value[2]) {
        throw new Error("Expected exactly one top-level version string");
      }
      const start = keyEnd + value[1].length;
      version = {
        text: JSON.parse(value[2]),
        start,
        end: start + value[2].length,
      };
    }
  }

  if (!version) {
    throw new Error("Expected exactly one top-level version string");
  }
  return version;
}

export function prepareVersionUpdate(source: string, target: string) {
  const { text: current, start, end } = locateVersion(source);
  const [major, minor, patch] = parseVersion(current);
  const [targetMajor, targetMinor, targetPatch] = parseVersion(target);
  const newer =
    major > targetMajor ||
    (major === targetMajor &&
      (minor > targetMinor || (minor === targetMinor && patch > targetPatch)));
  if (newer) {
    throw new Error(`${current} is newer than expected version ${target}`);
  }
  const updated =
    current === target
      ? source
      : source.slice(0, start) + JSON.stringify(target) + source.slice(end);
  return { current, updated };
}

function main(args: string[]) {
  const [mode, base] = args;
  if (args.length !== 2 || (mode !== "check" && mode !== "write")) {
    throw new Error(
      "Usage: bun scripts/version.ts <check|write> <base-version>",
    );
  }

  const target = patchVersion(base);
  const path = "package.json";
  if (!lstatSync(path).isFile())
    throw new Error("Expected a regular package.json");
  const source = readFileSync(path, "utf8");
  const { current, updated } = prepareVersionUpdate(source, target);
  if (current !== target) {
    if (mode === "check")
      throw new Error(`package.json: expected ${target}, found ${current}`);
    writeFileSync(path, updated);
  }
  console.log(target);
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
