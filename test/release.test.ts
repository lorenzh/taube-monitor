import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizePayload } from "../.github/scripts/normalize-payload";
import {
  confirmPublication,
  publishedNextHead,
  publishTag,
} from "../.github/scripts/publish-npm";
import { prereleaseVersion } from "../.github/scripts/release-pr";
import { patchVersion, prepareVersionUpdate } from "../scripts/version";

test("prepares only the top-level patch, preserving the contributor's bytes", () => {
  const target = patchVersion("1.2.9");
  expect(target).toBe("1.2.10");
  const source =
    '{\r\n  "nested": {"version":"1.0.0"}, "version" : "1.2.9"\r\n}\n';
  const expected = source.replace("1.2.9", target);
  expect(prepareVersionUpdate(source, target).updated).toBe(expected);
  expect(prepareVersionUpdate(expected, target).updated).toBe(expected);
  expect(() => prepareVersionUpdate(source, "1.2.8")).toThrow("newer");
  expect(() =>
    prepareVersionUpdate('{"version":"1.2.9","version":"1.2.9"}', target),
  ).toThrow("exactly one");
  expect(() => patchVersion("1.2.9-rc.1")).toThrow("Expected X.Y.Z");
});

test("normalizes dev metadata and README while retaining runtime fields and files", () => {
  const root = mkdtempSync(join(tmpdir(), "monitor-release-"));
  const file = (name: string) => join(root, name);
  try {
    const runtime = {
      bin: { "taube-monitor": "dist/cli.js" },
      engines: { node: ">=22.13" },
      dependencies: { "@losoft/taube": "~0.7.0" },
    };
    writeFileSync(
      file("package.json"),
      JSON.stringify({
        ...runtime,
        version: "1.0.0",
        files: ["dist/**"],
        packageManager: "bun",
        devDependencies: { lint: "1" },
        scripts: { check: "lint", postinstall: "setup" },
      }),
    );
    mkdirSync(file("dist"));
    writeFileSync(file("dist/cli.js"), "#!/usr/bin/env node\n");
    writeFileSync(file("README.md"), "docs");
    writeFileSync(file("LICENSE"), "consumer file");
    normalizePayload(root);
    expect(JSON.parse(readFileSync(file("package.json"), "utf8"))).toEqual({
      ...runtime,
      scripts: { postinstall: "setup" },
    });
    expect(readFileSync(file("dist/cli.js"), "utf8")).toBe(
      "#!/usr/bin/env node\n",
    );
    expect(existsSync(file("README.md"))).toBe(false);
    expect(readFileSync(file("LICENSE"), "utf8")).toBe("consumer file");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const version = "1.2.10";
const integrity = "sha512-test";
const published = {
  versions: { [version]: { dist: { integrity } } },
  "dist-tags": { latest: version },
};

test("retries matching releases and backfills older versions without moving latest", () => {
  expect(publishTag(version, integrity, published)).toBeUndefined();
  expect(() => publishTag(version, "different", published)).toThrow(
    "different integrity",
  );
  expect(publishTag("1.2.9", integrity, published)).toBe("backfill");
  expect(publishTag("1.2.11", integrity, published)).toBe("latest");
  expect(publishTag(version, integrity, undefined)).toBe("latest");
});

test("publishes prereleases under next without moving latest", () => {
  expect(prereleaseVersion("1.2.10", "42")).toBe("1.2.11-next.42");
  expect(() => prereleaseVersion("1.2.10", "")).toThrow("run number");
  expect(() => prereleaseVersion("1.2.10", "07")).toThrow("run number");
  expect(publishTag("1.2.11-next.42", integrity, published)).toBe("next");
  expect(publishTag("1.2.11-next.42", integrity, undefined)).toBe("next");
  const prior = {
    versions: { "1.2.11-next.42": { dist: { integrity } } },
    "dist-tags": { latest: version, next: "1.2.11-next.42" },
  };
  expect(publishTag("1.2.11-next.42", integrity, prior)).toBeUndefined();
  expect(() => publishTag("1.2.11-next.42", "other", prior)).toThrow(
    "different integrity",
  );
  expect(() => publishTag("1.2.11-rc.1", integrity, published)).toThrow(
    "stable or next",
  );
});

test("waits for registry visibility and fails on a conflict or deadline", async () => {
  let reads = 0;
  await confirmPublication(
    version,
    integrity,
    async () => (++reads === 2 ? published : undefined),
    1_000,
    1,
  );
  expect(reads).toBe(2);
  await expect(
    confirmPublication(version, "different", async () => published),
  ).rejects.toThrow("different integrity");
  await expect(
    confirmPublication(version, integrity, async () => undefined, 10, 5),
  ).rejects.toThrow("Timed out");
});

test("reads the source commit of the build currently tagged next", async () => {
  const next = "1.2.11-next.42";
  const dist = { integrity: "sha512-test" };
  const versions = {
    "1.2.10": { dist, gitHead: "stable-source" },
    [next]: { dist, gitHead: "next-source" },
  };
  expect(
    await publishedNextHead(async () => ({
      versions,
      "dist-tags": { latest: "1.2.10", next },
    })),
  ).toBe("next-source");
  expect(
    await publishedNextHead(async () => ({
      versions: { [next]: { dist } },
      "dist-tags": { next },
    })),
  ).toBeUndefined();
  expect(
    await publishedNextHead(async () => ({
      versions,
      "dist-tags": { latest: "1.2.10" },
    })),
  ).toBeUndefined();
});
