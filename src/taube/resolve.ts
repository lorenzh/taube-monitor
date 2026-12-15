// Resolve once, including any interpreter needed by the installed CLI or npm shim.
import {
  accessSync,
  closeSync,
  constants,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, relative, resolve } from "node:path";

export type ResolvedTaube = Readonly<{
  origin: "external" | "installed";
  executable: string;
  argvPrefix: readonly string[];
  launcherPath?: string;
  entryPath?: string;
  manifestPath?: string;
}>;

type Lookup = { env: NodeJS.ProcessEnv; windows: boolean };

function variable({ env, windows }: Lookup, name: string) {
  const key = windows
    ? Object.keys(env).find((k) => k.toUpperCase() === name)
    : name;
  return key ? env[key] : undefined;
}

function executable(path: string) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function* candidates(lookup: Lookup, name: string) {
  const { windows } = lookup;
  const extensions = windows
    ? (variable(lookup, "PATHEXT") || ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .filter(Boolean)
    : [""];
  for (const dir of (variable(lookup, "PATH") ?? "").split(
    windows ? ";" : ":",
  )) {
    if (!dir) continue;
    for (const ext of extensions) {
      const file = resolve(dir.replace(/^"(.*)"$/, "$1"), name + ext);
      if (executable(file)) yield file;
    }
  }
}

function nodePath(lookup: Lookup) {
  for (const path of candidates(lookup, "node")) {
    if (!lookup.windows || /\.(exe|com)$/i.test(path)) return path;
  }
  if (!process.versions.bun) return process.execPath;
  throw new Error("Node.js is required to launch Taube.");
}

function installed() {
  let manifestPath: string;
  try {
    manifestPath = createRequire(import.meta.url).resolve(
      "@losoft/taube/package.json",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND") return;
    throw error;
  }
  const { bin } = JSON.parse(readFileSync(manifestPath, "utf8"));
  const entryPath = resolve(dirname(manifestPath), bin.taube);
  return { manifestPath, entryPath };
}

// Never send session arguments through cmd.exe. Only decode direct Node
// forwarders, and require both sides of an IF EXIST shim to agree.
export function decodeNodeShim(source: string) {
  const lines = source
    .trim()
    .replaceAll("\\", "/")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^@/, ""))
    .filter(Boolean);
  const last = lines.at(-1) ?? "";
  const npm = /(?:^|&\s*)"%_prog%"\s+"%dp0%\/([^"%]+)"\s+%\*$/i.exec(last);
  const assignments = lines.filter((line) => /^set\s+"?_prog=/i.test(line));
  if (
    npm &&
    assignments.length === 2 &&
    /^set "_prog=%dp0%\/node\.exe"$/i.test(assignments[0]) &&
    /^set "_prog=node"$/i.test(assignments[1])
  )
    return { entry: npm[1], preferLocal: true };

  const program = lines.filter(
    (line) =>
      !/^(?:echo off|setlocal|set pathext=%pathext:;\.js;=;%)$/i.test(line),
  );
  const forward =
    /^(?:node(?:\.exe)?|"node(?:\.exe)?")\s+"%~dp0\/?([^"%]+)"\s+%\*$/i;
  if (program.length === 1) {
    const simple = forward.exec(program[0]);
    if (simple) return { entry: simple[1], preferLocal: false };
  }
  if (
    program.length !== 5 ||
    !/^if exist "%~dp0\/node\.exe"\s*\($/i.test(program[0]) ||
    !/^\)\s*else\s*\($/i.test(program[2]) ||
    program[4] !== ")"
  )
    return;
  const local = /^"%~dp0\/node\.exe"\s+"%~dp0\/?([^"%]+)"\s+%\*$/i.exec(
    program[1],
  );
  if (local && local[1] === forward.exec(program[3])?.[1])
    return { entry: local[1], preferLocal: true };
}

function nodeShim(launcherPath: string, lookup: Lookup) {
  const shim = decodeNodeShim(readFileSync(launcherPath, "utf8"));
  if (!shim) return;
  const entryPath = resolve(dirname(launcherPath), shim.entry);
  const local = resolve(dirname(launcherPath), "node.exe");
  return {
    executable:
      shim.preferLocal && executable(local) ? local : nodePath(lookup),
    entryPath,
    argvPrefix: [entryPath],
  };
}

// Pin the interpreter of a Unix npm executable as well. Other executable
// formats (including opaque wrapper scripts) are left to the kernel.
function nodeShebang(path: string) {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const header = Buffer.alloc(64);
    readSync(fd, header);
    return /^#!\s*\/usr\/bin\/env[ \t]+node\r?\n/.test(header.toString());
  } catch {
    // Execute-only binaries can be launched even when unreadable.
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function external(
  launcherPath: string,
  lookup: Lookup,
): ResolvedTaube | undefined {
  const { windows } = lookup;
  const origin = "external";
  if (windows && /\.(cmd|bat)$/i.test(launcherPath)) {
    const shim = nodeShim(launcherPath, lookup);
    return shim && { origin, launcherPath, ...shim };
  }
  if (!windows && nodeShebang(launcherPath)) {
    const entryPath = realpathSync(launcherPath);
    return {
      origin,
      launcherPath,
      entryPath,
      executable: nodePath(lookup),
      argvPrefix: [launcherPath],
    };
  }
  return { origin, launcherPath, executable: launcherPath, argvPrefix: [] };
}

function select(lookup: Lookup): ResolvedTaube {
  const pkg = installed();
  for (const launcher of candidates(lookup, "taube")) {
    if (pkg) {
      const shimDir = resolve(dirname(pkg.manifestPath), "../../.bin");
      if (lookup.windows && relative(shimDir, dirname(launcher)) === "")
        continue;
      if (relative(pkg.entryPath, realpathSync(launcher)) === "") continue;
    }
    const target = external(launcher, lookup);
    // An opaque batch file is not a viable candidate. Once a target has
    // been selected, any failure belongs to that launch and is never retried.
    if (target) return target;
  }
  if (!pkg) throw new Error("Taube CLI not found.");
  return {
    origin: "installed",
    executable: nodePath(lookup),
    argvPrefix: [pkg.entryPath],
    ...pkg,
  };
}

export function resolveTaube(
  env: NodeJS.ProcessEnv,
  platform = process.platform,
): ResolvedTaube {
  const target = select({ env, windows: platform === "win32" });
  Object.freeze(target.argvPrefix);
  return Object.freeze(target);
}
