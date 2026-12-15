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
import { delimiter, dirname, relative, resolve } from "node:path";

export type ResolvedTaube = Readonly<{
  origin: "external" | "installed";
  executable: string;
  argvPrefix: readonly string[];
  launcherPath?: string;
  entryPath?: string;
  manifestPath?: string;
}>;

const windows = process.platform === "win32";

function variable(env: NodeJS.ProcessEnv, name: string) {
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

function* candidates(env: NodeJS.ProcessEnv, name: string) {
  const extensions = windows
    ? (variable(env, "PATHEXT") || ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .filter(Boolean)
    : [""];
  for (const dir of (variable(env, "PATH") ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of extensions) {
      const file = resolve(dir.replace(/^"(.*)"$/, "$1"), name + ext);
      if (executable(file)) yield file;
    }
  }
}

function nodePath(env: NodeJS.ProcessEnv) {
  for (const path of candidates(env, "node")) {
    if (!windows || /\.(exe|com)$/i.test(path)) return path;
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

// Decode the forwarding form instead of sending session data through cmd.exe.
// npm first tries node.exe beside the shim, then the caller's PATH.
function nodeShim(launcherPath: string, env: NodeJS.ProcessEnv) {
  const source = readFileSync(launcherPath, "utf8").trim();
  const npm =
    /"_prog=node"/i.test(source) &&
    /"%_prog%"\s+"%dp0%[\\/]([^"%]+)"\s+%\*$/i.exec(source);
  const simple =
    /^(?:@?echo off\s+)?@?"?node(?:\.exe)?"?\s+"%~dp0[\\/]?([^"%]+)"\s+%\*$/i.exec(
      source,
    );
  const match = npm || simple;
  if (!match) throw new Error("Unsupported Taube batch launcher.");
  const entryPath = resolve(dirname(launcherPath), match[1]);
  const local = resolve(dirname(launcherPath), "node.exe");
  return {
    executable: npm && executable(local) ? local : nodePath(env),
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

function external(launcherPath: string, env: NodeJS.ProcessEnv): ResolvedTaube {
  const origin = "external";
  if (windows && /\.(cmd|bat)$/i.test(launcherPath))
    return { origin, launcherPath, ...nodeShim(launcherPath, env) };
  if (!windows && nodeShebang(launcherPath)) {
    const entryPath = realpathSync(launcherPath);
    return {
      origin,
      launcherPath,
      entryPath,
      executable: nodePath(env),
      argvPrefix: [launcherPath],
    };
  }
  return { origin, launcherPath, executable: launcherPath, argvPrefix: [] };
}

function select(env: NodeJS.ProcessEnv): ResolvedTaube {
  const pkg = installed();
  for (const launcher of candidates(env, "taube")) {
    if (pkg) {
      const shimDir = resolve(dirname(pkg.manifestPath), "../../.bin");
      if (windows && relative(shimDir, dirname(launcher)) === "") continue;
      if (relative(pkg.entryPath, realpathSync(launcher)) === "") continue;
    }
    return external(launcher, env);
  }
  if (!pkg) throw new Error("Taube CLI not found.");
  return {
    origin: "installed",
    executable: nodePath(env),
    argvPrefix: [pkg.entryPath],
    ...pkg,
  };
}

export function resolveTaube(env: NodeJS.ProcessEnv): ResolvedTaube {
  const target = select(env);
  Object.freeze(target.argvPrefix);
  return Object.freeze(target);
}
