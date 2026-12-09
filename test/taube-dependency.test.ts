import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestTaube, pinTaube } from "../.github/scripts/taube-dependency";

const manifest = `{
  "version": "0.9.1",
  "dependencies": {
    "@losoft/taube":   "next"
  },
  "devDependencies": {
    "typescript": "6.0.3"
  }
}
`;

test("a stable release pins the latest Taube and keeps the formatting", () => {
  expect(pinTaube(manifest, "0.8.0")).toBe(
    manifest.replace('"next"', '"~0.8.0"'),
  );
});

test.each([
  ["a prerelease", manifest, "0.8.0-next.3"],
  ["a pinned range", manifest.replace('"next"', '"~0.7.0"'), "0.8.0"],
  ["no Taube dependency", '{"dependencies":{}}', "0.8.0"],
  [
    "Taube only as a dev dependency",
    '{"devDependencies":{"@losoft/taube":"next"}}',
    "0.8.0",
  ],
])("pinning rejects %s", (_, source, version) => {
  expect(() => pinTaube(source, version)).toThrow();
});

async function withRegistry<T>(
  reply: Response | (() => Response),
  run: (registry: string) => Promise<T>,
) {
  const server = Bun.serve({
    port: 0,
    fetch: (request) =>
      new URL(request.url).pathname === "/@losoft%2Ftaube/latest"
        ? typeof reply === "function"
          ? reply()
          : reply.clone()
        : new Response("not found", { status: 404 }),
  });
  try {
    return await run(`http://localhost:${server.port}/`);
  } finally {
    server.stop(true);
  }
}

test("the latest Taube comes from the latest tag on the registry", async () => {
  expect(
    await withRegistry(Response.json({ version: "0.8.0" }), latestTaube),
  ).toBe("0.8.0");
  await expect(
    withRegistry(Response.json({ version: "0.8.0-next.1" }), latestTaube),
  ).rejects.toThrow("stable");
  await expect(
    withRegistry(new Response("", { status: 503 }), latestTaube),
  ).rejects.toThrow("503");
});

test("the publish step rewrites the packed manifest", async () => {
  const dir = mkdtempSync(join(tmpdir(), "monitor-pin-"));
  try {
    const file = join(dir, "package.json");
    writeFileSync(file, manifest);
    const result = await withRegistry(
      Response.json({ version: "0.8.0" }),
      async (registry) => {
        const child = Bun.spawn(
          [
            process.execPath,
            join(import.meta.dir, "../.github/scripts/taube-dependency.ts"),
            file,
          ],
          { env: { ...process.env, npm_config_registry: registry } },
        );
        return {
          out: await new Response(child.stdout).text(),
          code: await child.exited,
        };
      },
    );
    expect(result).toEqual({ out: "0.8.0\n", code: 0 });
    expect(JSON.parse(readFileSync(file, "utf8")).dependencies).toEqual({
      "@losoft/taube": "~0.8.0",
    });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
