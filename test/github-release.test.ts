import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { headings, parseSubject } from "../.github/scripts/conventional";
import { createRelease } from "../.github/scripts/github-release";

test("parses every supported type with optional scope and breaking marker", () => {
  for (const type of Object.keys(headings) as (keyof typeof headings)[]) {
    for (const scope of ["", "(cli)"]) {
      for (const marker of ["", "!"]) {
        expect(parseSubject(`${type}${scope}${marker}: change`)).toEqual({
          type,
          scope: scope ? "cli" : undefined,
          breaking: !!marker,
          description: "change",
        });
      }
    }
  }
  for (const invalid of [
    "FEAT: a",
    "other: b",
    "ci:no",
    "ci: ",
    "ci:    ",
    "ci(): x",
    "ci( ): x",
    "ci(a(b)): x",
    "ci!!: x",
    "ci: a\nb",
    "ci: a\r",
    "ci: a\u2028",
    "ci:\tx",
  ]) {
    expect(parseSubject(invalid)).toBeUndefined();
  }
});

test("releases the exact push, keeps skipped merges, and retries without changing existing objects", async () => {
  const cwd = process.cwd();
  const fixture = mkdtempSync(join(tmpdir(), "taube-github-release-"));
  function git(...args: string[]) {
    return execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.test",
        "-c",
        "commit.gpgSign=false",
        ...args,
      ],
      { cwd: fixture, encoding: "utf8" },
    ).trim();
  }
  function commit(subject: string) {
    git("commit", "--allow-empty", "-qm", subject);
    return git("rev-parse", "HEAD");
  }
  type RecordBody = Record<string, string>;
  const tags = new Map<string, string>();
  const annotatedTags = new Map<string, string>();
  const releases: RecordBody[] = [];
  const writes: string[] = [];
  let failCreate = false;
  function tagRef(tag: string) {
    const sha = tags.get(tag);
    if (!sha) return undefined;
    return {
      object: { type: annotatedTags.has(sha) ? "tag" : "commit", sha },
    };
  }
  function tagObject(sha: string) {
    const commit = annotatedTags.get(sha);
    if (!commit) throw new Error("Missing annotated tag object");
    return { object: { type: "commit", sha: commit } };
  }
  function createTag(body: RecordBody) {
    const tag = body.ref.slice("refs/tags/".length);
    expect(tags.has(tag)).toBe(false);
    tags.set(tag, body.sha);
    git("tag", tag, body.sha);
  }
  async function request(path: string, data?: unknown) {
    const body = data as RecordBody;
    if (path === "releases?per_page=100&page=1") return releases;
    if (path.startsWith("git/ref/tags/"))
      return tagRef(path.slice("git/ref/tags/".length));
    if (path.startsWith("git/tags/"))
      return tagObject(path.slice("git/tags/".length));
    if (path === "git/refs") {
      createTag(body);
    } else if (path === "releases") {
      if (failCreate) throw new Error("temporary create failure");
      releases.push(body);
    } else throw new Error(`Unexpected request ${path}`);
    writes.push(path);
  }
  try {
    process.chdir(fixture);
    git("init", "-q", "-b", "main");
    const baseline = commit("unrelated old history");
    const docs = commit("docs(cli): explain flags");
    commit("Legacy title");
    const first = commit("feat(api)!: expand <output>");
    failCreate = true;
    await expect(
      createRelease("1.0.0", first, request, baseline),
    ).rejects.toThrow("temporary create failure");
    expect(writes).toEqual(["git/refs"]);
    failCreate = false;
    await createRelease("1.0.0", first, request, baseline);
    expect(writes).toEqual(["git/refs", "releases"]);
    const release = releases[0];
    expect(release.target_commitish).toBe(first);
    expect(release.body).toContain(
      "## Documentation\n\n- **cli** · explain flags",
    );
    expect(release.body).toContain("## Other changes\n\n- Legacy title");
    expect(release.body).toContain(
      "## Features\n\n- **Breaking** **api** · expand &lt;output&gt;",
    );
    expect(release.body).not.toContain("unrelated old history");
    git("tag", "v0.9.9", docs);
    releases.push({ tag_name: "v0.9.9" });
    const tagObject = "a".repeat(40);
    tags.set("v1.0.0", tagObject);
    annotatedTags.set(tagObject, first);
    // GitHub ignores the creation hint once the tag exists.
    for (const hint of ["main", docs]) {
      release.target_commitish = hint;
      await createRelease("1.0.0", first, request, baseline);
      expect(writes).toEqual(["git/refs", "releases"]);
    }
    release.target_commitish = first;
    annotatedTags.set(tagObject, docs);
    await expect(
      createRelease("1.0.0", first, request, baseline),
    ).rejects.toThrow("different commit");
    tags.delete("v1.0.0");
    await expect(
      createRelease("1.0.0", first, request, baseline),
    ).rejects.toThrow("differs");
    tags.set("v1.0.0", first);
    release.body += "changed";
    await expect(
      createRelease("1.0.0", first, request, baseline),
    ).rejects.toThrow("differs");
    expect(writes).toHaveLength(2);
    commit("docs: skipped merge");
    git("tag", "v1.0.1"); // Bare version tag has no published GitHub Release.
    const next = commit("fix: restore output");
    await createRelease("1.0.2", next, request, baseline);
    expect(releases.at(-1)?.body).toContain("skipped merge");
    expect(releases.at(-1)?.body).toContain("restore output");
    expect(releases.at(-1)?.body).not.toContain("explain flags");
    await expect(
      createRelease("1.0.3", first, request, baseline),
    ).rejects.toThrow("exact push");
  } finally {
    process.chdir(cwd);
    rmSync(fixture, { recursive: true, force: true });
  }
});
