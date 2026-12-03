import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nextVersion } from "../scripts/version";

test.each([
  ["patch", "1.2.10"],
  ["minor", "1.3.0"],
  ["major", "2.0.0"],
] as const)("uses the requested %s bump", (bump, expected) => {
  expect(nextVersion("1.2.9", bump)).toBe(expected);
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
test("guard posts a successful result on the current dispatch head", () => {
  const result = runWorkflow("report-ci.ts", {
    [prEndpoint]: pr,
    [statusEndpoint]: {},
  });
  expect(result.exit).toBe(0);
  expect(result.requests.at(-1)?.body.state).toBe("success");
});

test("guard reports a failed run for the current fork head", () => {
  const fork = { ...pr.head, repo: { full_name: "fork/monitor" } };
  const result = runWorkflow(
    "report-ci.ts",
    {
      [`${repository}/pulls?state=open&base=main&head=fork%3Atopic`]: [
        { ...pr, head: fork },
      ],
      [statusEndpoint]: {},
    },
    {
      GITHUB_EVENT_NAME: "workflow_run",
      HEAD_REPO: "fork/monitor",
      HEAD_OWNER: "fork",
      HEAD_BRANCH: "topic",
      RESULT: "failure",
    },
  );
  expect(result.exit).toBe(0);
  expect(result.requests.at(-1)?.body.state).toBe("failure");
});

const openPulls = `${repository}/pulls?state=open&base=main&per_page=100&page=`;

test("the title reporter selects the run head for both status and concurrency", () => {
  const workflow = Bun.YAML.parse(
    readFileSync(
      join(import.meta.dir, "../.github/workflows/pr-title-status.yml"),
      "utf8",
    ),
  );
  const selector = `\${{ github.event.workflow_run.head_sha || inputs.head_sha }}`;
  expect(workflow).toMatchObject({
    jobs: {
      report: {
        env: { HEAD_SHA: selector },
        concurrency: { group: `pr-title-${selector}` },
      },
    },
  });
});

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

test("title edits update the status on the same fork head", () => {
  const fork = { ...pr.head, repo: { full_name: "fork/monitor" } };
  for (const [title, state] of [
    ["fix: report live titles", "success"],
    ["WIP", "failure"],
    ["fix: report updated titles", "success"],
  ]) {
    const result = runWorkflow(
      "report-title.ts",
      {
        [`${openPulls}1`]: [{ ...pr, title, head: fork }],
        [statusEndpoint]: {},
      },
      { GITHUB_EVENT_NAME: "workflow_run" },
    );
    expect(result.requests.at(-1)).toMatchObject({
      endpoint: statusEndpoint,
      body: { state },
    });
  }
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
