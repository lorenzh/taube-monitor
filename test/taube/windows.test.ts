import { expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  spawnResolvedTaube,
  spawnResolvedTaubeSync,
} from "../../src/taube/process.ts";
import { decodeNodeShim, resolveTaube } from "../../src/taube/resolve.ts";

// npm cmd-shim output for an env-node entry in @losoft/taube/dist.
const npm = String.raw`@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\node.exe" (
  SET "_prog=%dp0%\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\..\@losoft\taube\dist\cli.js" %*
`;

// Corepack's pnpm.cmd and yarn.cmd use the same two-branch forwarding form.
const pnpm = String.raw`@SETLOCAL
@IF EXIST "%~dp0\node.exe" (
  "%~dp0\node.exe"  "%~dp0\..\dist\pnpm.js" %*
) ELSE (
  @SET PATHEXT=%PATHEXT:;.JS;=;%
  node  "%~dp0\..\dist\pnpm.js" %*
)
`;
const yarn = pnpm.replaceAll("pnpm.js", "yarn.js");

test.each([
  [npm, "../@losoft/taube/dist/cli.js"],
  [pnpm, "../dist/pnpm.js"],
  [yarn, "../dist/yarn.js"],
  [
    pnpm
      .replace("@SETLOCAL\n", "")
      .replace("@SET PATHEXT", "@SETLOCAL\n  @SET PATHEXT"),
    "../dist/pnpm.js",
  ],
])(
  "decodes a Node forwarding shim with a local interpreter branch %#",
  (source, entry) => {
    expect(decodeNodeShim(source.replaceAll("\n", "\r\n"))).toEqual({
      entry,
      preferLocal: true,
    });
  },
);

test("only plain Node argument forwarding can bypass the batch interpreter", () => {
  expect(decodeNodeShim('@node "%~dp0cli with spaces.js" %*')).toEqual({
    entry: "cli with spaces.js",
    preferLocal: false,
  });
  for (const source of [
    "@custom-launcher %*",
    pnpm.replace("pnpm.js", "different.js"),
    npm.replace("%*", "--extra %*"),
    npm.replace('SET "_prog=%dp0%\\node.exe"', 'SET "_prog=custom.exe"'),
    npm.replace('"%_prog%"', 'echo "%_prog%"'),
    '@node" "%~dp0cli.js" %*',
    pnpm.replace("%*", "%* & echo extra"),
  ]) {
    expect(decodeNodeShim(source)).toBeUndefined();
  }
});

test("Windows lookup honours Path and PATHEXT, skips opaque launchers and freezes the Node prefix", () => {
  const root = mkdtempSync(join(tmpdir(), "win lookup-"));
  const early = join(root, "early");
  const bin = join(root, "bin");
  const shim = join(bin, "taube.CMD");
  const native = join(bin, "taube.EXE");
  const localNode = join(bin, "node.exe");
  const pathNode = join(early, "node.EXE");
  const env = { Path: `"${early}";${bin}`, Pathext: ".CMD;.EXE;.BAT" };
  const put = (path: string, data = "") =>
    writeFileSync(path, data, { mode: 0o755 });
  try {
    mkdirSync(early);
    mkdirSync(bin);
    put(pathNode);
    put(join(early, "taube.BAT"), "@custom-launcher %*");
    expect(resolveTaube(env, "win32")).toMatchObject({
      origin: "installed",
      executable: pathNode,
    });
    put(native);
    put(shim, npm);
    const entry = resolve(bin, "../@losoft/taube/dist/cli.js");
    const target = resolveTaube(env, "win32");
    expect(target).toEqual({
      origin: "external",
      launcherPath: shim,
      entryPath: entry,
      executable: pathNode,
      argvPrefix: [entry],
    });
    expect(Object.isFrozen(target.argvPrefix)).toBe(true);
    put(localNode);
    put(shim, yarn);
    expect(resolveTaube(env, "win32")).toMatchObject({
      executable: localNode,
      argvPrefix: [join(root, "dist/yarn.js")],
    });
    expect(resolveTaube({ ...env, Pathext: ".EXE;.CMD" }, "win32")).toEqual({
      origin: "external",
      launcherPath: native,
      executable: native,
      argvPrefix: [],
    });
    put(shim, "@custom %*");
    expect(resolveTaube(env, "win32").executable).toBe(native);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the decoded shim runs the same entry with literal arguments after PATH changes", async () => {
  const node = Bun.which("node");
  if (!node) throw new Error("Missing Node.js");
  const root = mkdtempSync(join(tmpdir(), "shim literal-"));
  try {
    if (process.platform !== "win32") symlinkSync(node, join(root, "node.exe"));
    const env = { Path: `${root};${dirname(node)}`, PATHEXT: ".cmd;.exe" };
    const launcher = join(root, "taube.cmd");
    const entry = join(root, "entry point.cjs");
    writeFileSync(
      launcher,
      pnpm.replaceAll("..\\dist\\pnpm.js", "entry point.cjs"),
      { mode: 0o755 },
    );
    writeFileSync(entry, "console.log(JSON.stringify(process.argv.slice(2)))");
    const target = resolveTaube(env, "win32");
    expect(target.entryPath).toBe(entry);
    const args = ["space here", 'a "quote" & | ^ %PATH% ! <>', ""];
    const options = { env: { PATH: "" } };
    const sync = spawnResolvedTaubeSync(target, args, options);
    expect(JSON.parse(sync.stdout.toString())).toEqual(args);
    const child = spawnResolvedTaube(target, args, options);
    expect(await new Response(child.stdout).json()).toEqual(args);
    expect(await child.exited).toBe(0);
    rmSync(entry);
    expect(
      spawnResolvedTaubeSync(target, ["--version"], options).status,
    ).not.toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
