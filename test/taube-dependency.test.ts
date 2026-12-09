import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  releaseTaube,
  setTaubeVersion,
  taubeVersion,
  verifyLock,
} from "../.github/scripts/taube-dependency";

const manifest = `{
  "version": "0.9.1",
  "devDependencies": {
    "@losoft/taube-next": "npm:@losoft/taube@next"
  },
  "dependencies": {
    "@losoft/taube":   "~0.7.0"
  }
}
`;
const lock = `{
  "lockfileVersion": 2,
  "workspaces": {
    "": {
      "name": "@losoft/taube-monitor",
      "dependencies": {
        "@losoft/taube": "~0.7.0",
      },
      "devDependencies": {
        "@losoft/taube-next": "npm:@losoft/taube@next",
        "typescript": "6.0.3",
      },
    },
  },
  "packages": {
    "@agentclientprotocol/sdk": ["@agentclientprotocol/sdk@1.9.0", "", {}, "sha512-sdk19"],

    "@losoft/taube": ["@losoft/taube@0.7.0", "", { "dependencies": { "@agentclientprotocol/sdk": "1.9.0" } }, "sha512-taube070"],

    "@losoft/taube-next": ["@losoft/taube@0.7.1-next.203", "", { "dependencies": { "@agentclientprotocol/sdk": "1.9.0" } }, "sha512-next203"],

    "typescript": ["typescript@6.0.3", "", {}, "sha512-ts603"],
  }
}
`;
const raised = lock
  .replace('"@losoft/taube": "~0.7.0"', '"@losoft/taube": "~0.8.0"')
  .replace("@losoft/taube@0.7.0", "@losoft/taube@0.8.0")
  .replace("sha512-taube070", "sha512-taube080");

test("the release writes the Taube range and keeps the formatting", () => {
  const updated = setTaubeVersion(manifest, "0.8.0");
  expect(updated).toBe(manifest.replace("~0.7.0", "~0.8.0"));
  expect(taubeVersion(updated)).toBe("0.8.0");
  expect(() => setTaubeVersion(manifest, "0.8.0-next.1")).toThrow();
  expect(() => setTaubeVersion('{"version":"1.0.0"}', "0.8.0")).toThrow();
});

test("a manifest without the Taube dependency has no version", () => {
  expect(taubeVersion('{"version":"1.0.0"}')).toBeUndefined();
  expect(() =>
    taubeVersion('{"dependencies":{"@losoft/taube":"next"}}'),
  ).toThrow("~X.Y.Z");
});

test("the release moves to a newer stable Taube and never back", () => {
  expect(releaseTaube("0.7.0", "0.8.0")).toBe("0.8.0");
  expect(releaseTaube("0.7.9", "0.7.10")).toBe("0.7.10");
  expect(releaseTaube("0.8.0", "0.8.0")).toBe("0.8.0");
  expect(releaseTaube("0.8.0", "0.7.5")).toBe("0.8.0");
  expect(releaseTaube(undefined, "0.8.0")).toBeUndefined();
  expect(() => releaseTaube("0.7.0", "0.8.0-next.3")).toThrow();
});

test("the lockfile may change for the new Taube release", () => {
  expect(() => verifyLock(lock, raised, "0.8.0")).not.toThrow();
});

test("the lockfile may change a package that Taube depends on", () => {
  const head = raised
    .replace(
      '"@losoft/taube@0.8.0", "", { "dependencies": { "@agentclientprotocol/sdk": "1.9.0" } }',
      '"@losoft/taube@0.8.0", "", { "dependencies": { "@agentclientprotocol/sdk": "2.0.0" } }',
    )
    .replace(
      '"@agentclientprotocol/sdk": ["@agentclientprotocol/sdk@1.9.0", "", {}, "sha512-sdk19"],',
      '"@agentclientprotocol/sdk": ["@agentclientprotocol/sdk@2.0.0", "", {}, "sha512-sdk20"],\n\n    "@losoft/taube-next/@agentclientprotocol/sdk": ["@agentclientprotocol/sdk@1.9.0", "", {}, "sha512-sdk19"],',
    );
  expect(() => verifyLock(lock, head, "0.8.0")).not.toThrow();
});

test.each([
  ["another version", raised, "0.8.1"],
  ["no change", lock, "0.8.0"],
  [
    "an unrelated package",
    raised.replace("typescript@6.0.3", "typescript@6.0.4"),
    "0.8.0",
  ],
  [
    "the nightly build",
    raised.replace("0.7.1-next.203", "0.8.1-next.210"),
    "0.8.0",
  ],
  [
    "a new dev dependency",
    raised.replace(
      '"typescript": "6.0.3",',
      '"typescript": "6.0.3", "x": "1",',
    ),
    "0.8.0",
  ],
])("the lockfile must not change for %s", (_, head, version) => {
  expect(() => verifyLock(lock, head, version)).toThrow("must change only");
});

// Runs the release script in a synthetic repository. The registry and the
// Bun that resolves the lockfile are stand-ins.
async function release(latest: string, tamper?: (cwd: string) => void) {
  const cwd = mkdtempSync(join(tmpdir(), "monitor-release-taube-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const server = Bun.serve({
    port: 0,
    fetch: () => Response.json({ version: latest }),
  });
  try {
    git("init", "--initial-branch=main");
    git("config", "user.name", "Release Test");
    git("config", "user.email", "test@example.com");
    git("remote", "add", "origin", ".");
    const plugin = "plugins/taube-monitor/.claude-plugin";
    mkdirSync(join(cwd, plugin), { recursive: true });
    writeFileSync(join(cwd, "package.json"), manifest);
    writeFileSync(join(cwd, `${plugin}/plugin.json`), '{"version":"0.9.1"}\n');
    writeFileSync(join(cwd, "bun.lock"), lock);
    writeFileSync(join(cwd, ".gitignore"), "/bin\n/calls\n");
    git("add", ".");
    git("commit", "-m", "chore: release v0.9.1");
    git("tag", "v0.9.1");
    git("commit", "--allow-empty", "-m", "fix: synthetic change");
    const snapshot = git("rev-parse", "HEAD");
    const bin = join(cwd, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\nif [ "$1" = push ]; then exit 0; fi\nexec "${Bun.which("git")}" "$@"\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, "bun"),
      `#!/bin/sh\necho "$*" >> calls\nsed -i -e 's/"~0.7.0"/"~${latest}"/' -e 's/taube@0.7.0/taube@${latest}/' -e 's/taube070/taubenew/' bun.lock\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, "gh"),
      `#!${process.execPath}
const args = process.argv.slice(2);
const endpoint = args[3];
if (args[1] === "--paginate") {
  console.log(JSON.stringify([[{ tag_name: "v0.9.1", draft: false, prerelease: false }]]));
} else if (args[2] === "GET" && endpoint.includes("/pulls?")) {
  console.log("[]");
} else if (args[2] === "POST" && endpoint.endsWith("/pulls")) {
  console.log(JSON.stringify({ number: 35, draft: false }));
}
`,
      { mode: 0o755 },
    );
    const script = join(import.meta.dir, "../.github/scripts/release-pr.ts");
    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_REPOSITORY: "owner/monitor",
      GH_TOKEN: "synthetic",
      npm_config_registry: `http://localhost:${server.port}/`,
    };
    const sync = Bun.spawn([process.execPath, script, "sync"], {
      cwd,
      env,
      stderr: "pipe",
    });
    const syncError = await new Response(sync.stderr).text();
    expect(syncError).not.toContain("error:");
    expect(await sync.exited).toBe(0);
    tamper?.(cwd);
    const head = git("rev-parse", "HEAD");
    const verify = Bun.spawnSync(
      [process.execPath, script, "verify", snapshot, head, "release"],
      { cwd },
    );
    return {
      verify: verify.exitCode,
      error: verify.stderr.toString(),
      changed: git("diff", "--name-only", snapshot, head).split("\n"),
      range: JSON.parse(git("show", `${head}:package.json`)).dependencies[
        "@losoft/taube"
      ],
      calls: readFileSync(join(cwd, "calls"), { encoding: "utf8", flag: "a+" }),
    };
  } finally {
    server.stop(true);
    rmSync(cwd, { force: true, recursive: true });
  }
}

test("the release pull request raises Taube to the latest release", async () => {
  const result = await release("0.8.0");
  expect(result.error).toBe("");
  expect(result.verify).toBe(0);
  expect(result.range).toBe("~0.8.0");
  expect(result.calls).toBe("install --lockfile-only --ignore-scripts\n");
  expect(result.changed).toContain("bun.lock");
  expect(result.changed).toContain("package.json");
});

test("the release keeps the Taube range when no newer release exists", async () => {
  const result = await release("0.7.0");
  expect(result.error).toBe("");
  expect(result.verify).toBe(0);
  expect(result.range).toBe("~0.7.0");
  expect(result.calls).toBe("");
  expect(result.changed).not.toContain("bun.lock");
});

test("the release check rejects another lockfile change", async () => {
  const result = await release("0.8.0", (cwd) => {
    const file = join(cwd, "bun.lock");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "typescript@6.0.3",
        "typescript@9.9.9",
      ),
    );
    execFileSync("git", ["commit", "-q", "--amend", "--no-edit", "bun.lock"], {
      cwd,
    });
  });
  expect(result.verify).not.toBe(0);
  expect(result.error).toContain("must change only");
});
