import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nextVersion, releaseKind } from "../scripts/version";

test.each([
  ["feat: new report", "minor"],
  ["feat(inspector): new report", "minor"],
  ["feat!: new report", "minor"],
  ["feat(inspector)!: new report", "minor"],
  ["fix: adjust feature", "patch"],
  ["Feat: new report", "patch"],
  [" feat: new report", "patch"],
  ["feat(): new report", "patch"],
  ["feat(scope)!!: new report", "patch"],
  ["fix: first line\nfeat: second line", "patch"],
  ["feat(scope\ninjected): new report", "patch"],
] as const)("classifies %j as %s", (title, kind) => {
  expect(releaseKind(title)).toBe(kind);
  expect(nextVersion("1.2.9", kind)).toBe(
    kind === "minor" ? "1.3.0" : "1.2.10",
  );
});

const repo = "owner/monitor";
const head = "a".repeat(40);
const base = "b".repeat(40);
const pr = {
  state: "open",
  title: "feat(cli)!: report",
  base: { ref: "main", sha: base },
  head: { ref: "topic", sha: head, repo: { full_name: repo } },
};
const bot = { email: "41898282+github-actions[bot]@users.noreply.github.com" };
const updateNote = "Prepared by Taube Monitor for PR #12.";
const manifest = (version: string) => `{\n  "version": "${version}"\n}\n`;
const file = (version: string) => ({
  encoding: "base64",
  content: Buffer.from(manifest(version)).toString("base64"),
});
const signedMinor = {
  author: bot,
  committer: { email: "noreply@github.com" },
  verification: { verified: true },
  message: `chore: prepare version 1.3.0\n\n${updateNote}\n`,
  tree: { sha: "tree" },
  parents: [{ sha: "parent" }],
};

function runWorkflow(
  script: string,
  responses: Record<string, unknown>,
  env: Record<string, string> = {},
) {
  const cwd = mkdtempSync(join(tmpdir(), "monitor-pr-release-"));
  const calls = join(cwd, "calls");
  try {
    writeFileSync(calls, "");
    writeFileSync(join(cwd, "responses.json"), JSON.stringify(responses));
    writeFileSync(
      join(cwd, "gh"),
      `#!/usr/bin/env bun
import { appendFileSync } from "node:fs";
const [command, endpoint, input] = process.argv.slice(2);
const body = input ? await Bun.stdin.json() : undefined;
appendFileSync("calls", JSON.stringify({ endpoint, body }) + "\\n");
const responses = await Bun.file("responses.json").json();
if (command !== "api" || !(endpoint in responses)) {
  throw new Error("Unexpected request: " + endpoint);
}
console.log(JSON.stringify(responses[endpoint]));
`,
      { mode: 0o755 },
    );
    const result = Bun.spawnSync(
      [process.execPath, join(import.meta.dir, "../.github/scripts", script)],
      {
        cwd,
        env: {
          ...process.env,
          PATH: `${cwd}:${process.env.PATH}`,
          GITHUB_REPOSITORY: repo,
          GITHUB_EVENT_NAME: "workflow_dispatch",
          PR: "12",
          HEAD_SHA: head,
          RESULT: "success",
          ...env,
        },
      },
    );
    const requests = readFileSync(calls, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    return {
      exit: result.exitCode,
      stderr: result.stderr.toString(),
      requests,
    };
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

const repository = `repos/${repo}`;
const prEndpoint = `${repository}/pulls/12`;
const statusEndpoint = `${repository}/statuses/${head}`;
const baseManifest = `${repository}/contents/package.json?ref=${base}`;
const headManifest = `${repository}/contents/package.json?ref=${head}`;
const titleDispatch = `${repository}/actions/workflows/pr-title-status.yml/dispatches`;
const dispatch = `${repository}/actions/workflows/ci.yml/dispatches`;

function prepare(
  title: string,
  version: string,
  commit = signedMinor,
  parent = "1.2.9",
  parentHadExtraFile = false,
) {
  const entry = { path: "package.json", mode: "100644", sha: "blob" };
  const newHead = "c".repeat(40);
  return runWorkflow("prepare-patch.ts", {
    [prEndpoint]: { ...pr, title },
    [baseManifest]: file("1.2.9"),
    [`${repository}/git/commits/${head}`]: commit,
    [`${repository}/git/commits/parent`]: { tree: { sha: "parent-tree" } },
    [`${repository}/git/trees/tree`]: { tree: [entry] },
    [`${repository}/git/trees/parent-tree`]: {
      tree: [
        { ...entry, sha: "parent-blob" },
        ...(parentHadExtraFile
          ? [{ path: "README.md", mode: "100644", sha: "readme" }]
          : []),
      ],
    },
    [`${repository}/git/blobs/blob`]: file(version),
    [`${repository}/git/blobs/parent-blob`]: file(parent),
    graphql: { data: { createCommitOnBranch: { commit: { oid: newHead } } } },
    [dispatch]: {},
    [titleDispatch]: {},
  });
}

test.each([
  ["feat(cli)!: report", "1.2.10", "1.3.0"],
  ["fix: report", "1.3.0", "1.2.10"],
])("prepares %s against the current base", (title, version, expected) => {
  const { exit, requests, stderr } = prepare(title, version);
  expect({ exit, stderr }).toEqual({ exit: 0, stderr: "" });
  expect(requests.at(-2)).toEqual({
    endpoint: titleDispatch,
    body: { ref: "main", inputs: { head_sha: "c".repeat(40) } },
  });
  const mutation = requests.at(-3);
  expect(mutation.endpoint).toBe("graphql");
  const input = mutation.body.variables.input;
  expect(input.expectedHeadOid).toBe(head);
  expect(input.fileChanges.additions).toEqual([
    { path: "package.json", contents: file(expected).content },
  ]);
  expect(requests.at(-1)).toEqual({
    endpoint: dispatch,
    body: {
      ref: "main",
      inputs: { pull_request: "12", head_sha: "c".repeat(40) },
    },
  });
});

test("retries dispatch on the already prepared head", () => {
  const { exit, requests } = prepare(pr.title, "1.3.0");
  expect(exit).toBe(0);
  expect(requests.at(-1)?.body.inputs.head_sha).toBe(head);
  expect(requests.some(({ endpoint }) => endpoint === "graphql")).toBe(false);
});

test.each([
  ["1.3.1", signedMinor, "1.2.9"],
  ["1.3.0", { ...signedMinor, verification: { verified: false } }, "1.2.9"],
  [
    "1.3.0",
    { ...signedMinor, committer: { email: "user@example.test" } },
    "1.2.9",
  ],
  [
    "1.3.0",
    { ...signedMinor, message: "chore: prepare version 1.3.0" },
    "1.2.9",
  ],
  ["1.3.0", signedMinor, "1.2.11"],
])("preserves unrelated newer version %s", (version, commit, parent) => {
  const { exit, requests, stderr } = prepare(
    "fix: report",
    version,
    commit,
    parent,
  );
  expect(exit).toBe(1);
  expect(stderr).toContain("newer than expected version 1.2.10");
  expect(requests.some(({ body }) => body !== undefined)).toBe(false);
});

test("trusted prepare leaves fork branches to the contributor", () => {
  const fork = { ...pr.head, repo: { full_name: "fork/monitor" } };
  const result = runWorkflow("prepare-patch.ts", {
    [prEndpoint]: { ...pr, head: fork },
  });
  expect(result.exit).toBe(0);
  expect(result.requests).toEqual([{ endpoint: prEndpoint }]);
});

test("prepare refuses to lower the version if the signed commit changed other files", () => {
  const { exit, requests, stderr } = prepare(
    "fix: report",
    "1.3.0",
    signedMinor,
    "1.2.9",
    true,
  );
  expect(exit).toBe(1);
  expect(stderr).toContain("newer than expected version 1.2.10");
  expect(requests.some(({ body }) => body !== undefined)).toBe(false);
});

test("guard uses the live title when reporting a successful dispatch", () => {
  const result = runWorkflow("report-ci.ts", {
    [prEndpoint]: { ...pr, title: "fix: report" },
    [baseManifest]: file("1.2.9"),
    [headManifest]: file("1.3.0"),
    [statusEndpoint]: {},
  });
  expect(result.exit).toBe(0);
  expect(result.requests.at(-1)?.body.state).toBe("failure");
});

test("guard checks a fork against its live feature title", () => {
  const fork = { ...pr.head, repo: { full_name: "fork/monitor" } };
  const result = runWorkflow(
    "report-ci.ts",
    {
      [`${repository}/pulls?state=open&base=main&head=fork%3Atopic`]: [
        { ...pr, head: fork },
      ],
      [baseManifest]: file("1.2.9"),
      [headManifest]: file("1.3.0"),
      [statusEndpoint]: {},
    },
    {
      GITHUB_EVENT_NAME: "workflow_run",
      HEAD_REPO: "fork/monitor",
      HEAD_OWNER: "fork",
      HEAD_BRANCH: "topic",
    },
  );
  expect(result.exit).toBe(0);
  expect(result.requests.at(-1)?.body.state).toBe("success");
});

const openPulls = `${repository}/pulls?state=open&base=main&per_page=100&page=`;

test.each([
  ["ci: run checks", "success"],
  ["formerly valid title", "failure"],
  ["fix(cli)!: accept $(echo foo) and `commands`", "success"],
])("reports the live title %j on the exact head", (title, state) => {
  const result = runWorkflow("report-title.ts", {
    [`${openPulls}1`]: [{ ...pr, title }],
    [statusEndpoint]: {},
  });
  expect(
    result.requests
      .filter((r) => r.endpoint === statusEndpoint)
      .map((r) => [r.body.context, r.body.state]),
  ).toEqual([["Conventional PR title", state]]);
  expect(result.exit).toBe(state === "success" ? 0 : 1);
});

test("shared head with an invalid fork title on the next page fails", () => {
  const result = runWorkflow("report-title.ts", {
    [`${openPulls}1`]: Array(100).fill(pr),
    [`${openPulls}2`]: [
      {
        ...pr,
        title: "WIP",
        head: { ...pr.head, repo: { full_name: "fork/monitor" } },
      },
    ],
    [statusEndpoint]: {},
  });
  expect(result.requests.at(-1)?.body.state).toBe("failure");
});

test.each([
  {},
  { [`${openPulls}1`]: [{ ...pr, head: { ...pr.head, sha: base } }] },
])("lookup failure or stale head leaves a blocking status", (responses) => {
  const result = runWorkflow("report-title.ts", {
    ...responses,
    [statusEndpoint]: {},
  });
  expect(result.exit).toBe(1);
  expect(
    result.requests.filter((r) => r.body).map((r) => r.body.state),
  ).toEqual([]);
});
