import { expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  spawnResolvedTaube,
  spawnResolvedTaubeSync,
} from "../../src/taube/process.ts";
import { resolveTaube } from "../../src/taube/resolve.ts";

const literal = ['a "quote" & | ^ %PATH% ! <>', "space here", ""];

test.skipIf(process.platform === "win32")(
  "execution keeps the selected target across PATH changes and disappearance",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "target-"));
    try {
      const [first, second] = ["first", "second"].map((name) => {
        const dir = join(root, name);
        mkdirSync(dir);
        writeFileSync(
          join(dir, "taube"),
          `#!/bin/sh
printf '%s\\n' ${name} "$MARK" "$@"
printf diagnostic >&2
exit 7
`,
          { mode: 0o755 },
        );
        return dir;
      });
      const target = resolveTaube({ PATH: first });
      expect(Object.isFrozen(target)).toBe(true);
      expect(Object.isFrozen(target.argvPrefix)).toBe(true);
      const env = { PATH: second, MARK: "supplied" };
      expect(resolveTaube(env).executable).toBe(join(second, "taube"));
      const result = spawnResolvedTaubeSync(target, literal, { env });
      const expected = ["first", "supplied", ...literal, ""].join("\n");
      expect(result.status).toBe(7);
      expect(result.stdout.toString()).toBe(expected);
      const child = spawnResolvedTaube(target, literal, { env });
      expect(await new Response(child.stdout).text()).toBe(expected);
      expect(await new Response(child.stderr).text()).toBe("diagnostic");
      expect(await child.exited).toBe(7);
      rmSync(target.executable);
      expect(() => spawnResolvedTaubeSync(target, [], { env })).toThrow();
      await expect(
        (async () => spawnResolvedTaube(target, [], { env }).exited)(),
      ).rejects.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("prefix, stdin, stderr, timeout and cancellation are independent of lookup", async () => {
  const node = Bun.which("node");
  if (!node) throw new Error("Missing Node.js");
  const target = {
    origin: "external" as const,
    executable: node,
    argvPrefix: [
      "-e",
      `
 const input=require("node:fs").readFileSync(0,"utf8");
 console.log(JSON.stringify([input,...process.argv.slice(1)]));
 console.error("hidden");
 `,
      "fixed",
    ],
  };
  const env = { PATH: "" };
  const child = spawnResolvedTaube(target, literal, {
    env,
    prompt: "one\ntwo",
    stderr: "ignore",
  });
  expect(await new Response(child.stdout).json()).toEqual([
    "one\ntwo",
    "fixed",
    ...literal,
  ]);
  expect(await new Response(child.stderr).text()).toBe("");
  expect(await child.exited).toBe(0);
  const wait = { ...target, argvPrefix: ["-e", "setInterval(()=>{},1000)"] };
  const controller = new AbortController();
  const cancelled = spawnResolvedTaube(wait, [], {
    env,
    signal: controller.signal,
  });
  controller.abort();
  expect(await cancelled.exited).not.toBe(0);
  expect(() =>
    spawnResolvedTaube(wait, [], { env, signal: controller.signal }),
  ).toThrow();
  expect(
    await spawnResolvedTaube(wait, [], { env, timeout: 80 }).exited,
  ).not.toBe(0);
});

test.skipIf(process.platform === "win32")(
  "a later Node CLI is seen only on re-resolution, and its interpreter stays pinned",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "late-cli-"));
    try {
      const node = Bun.which("node");
      if (!node) throw new Error("Missing Node.js");
      symlinkSync(node, join(root, "node"));
      const env = { PATH: root };
      const fallback = resolveTaube(env);
      expect(fallback.origin).toBe("installed");
      const entry = join(root, "taube");
      writeFileSync(
        entry,
        "#!/usr/bin/env node\nconsole.log(JSON.stringify(process.argv.slice(2)))\n",
        { mode: 0o755 },
      );
      const target = resolveTaube(env);
      expect(target).toEqual({
        origin: "external",
        launcherPath: entry,
        executable: join(root, "node"),
        entryPath: entry,
        argvPrefix: [entry],
      });
      const result = spawnResolvedTaubeSync(target, literal, {
        env: { PATH: "" },
      });
      expect(JSON.parse(result.stdout.toString())).toEqual(literal);
      const child = spawnResolvedTaube(fallback, ["--version"], { env });
      expect(await child.exited).toBe(0);
      expect((await new Response(child.stdout).text()).trim()).toMatch(
        /^\d+\.\d+\.\d+/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
