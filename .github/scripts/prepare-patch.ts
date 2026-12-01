import { execFileSync } from "node:child_process";
import { patchVersion, prepareVersionUpdate } from "../../scripts/version";

const repo = process.env.GITHUB_REPOSITORY;
const number = process.env.PR;

function api(endpoint: string, body?: unknown): string {
  const options = body === undefined ? [] : ["--input", "-"];
  return execFileSync("gh", ["api", endpoint, ...options], {
    input: JSON.stringify(body),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}

interface PullRequest {
  state: string;
  base: { ref: string; sha: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
}

interface TreeEntry {
  path: string;
  mode: string;
  sha: string;
}

function preparePatch() {
  if (!repo || !number || !/^[1-9]\d*$/.test(number)) {
    throw new Error("Expected repository and pull request number");
  }

  const repository = `repos/${repo}`;
  const pr: PullRequest = JSON.parse(api(`${repository}/pulls/${number}`));
  if (pr.state !== "open" || pr.base.ref !== "main") return;
  if (pr.head.repo?.full_name !== repo) {
    console.log(
      "For a fork, update your branch from main. Run bun scripts/version.ts write <main-package-version>, commit package.json, and push to your fork.",
    );
    return;
  }
  if (pr.head.ref === "main" || pr.head.ref.startsWith("refs/")) {
    throw new Error("Expected a topic branch");
  }

  const base = JSON.parse(
    api(`${repository}/contents/package.json?ref=${pr.base.sha}`),
  );
  const basePackage = JSON.parse(
    Buffer.from(base.content, "base64").toString("utf8"),
  );
  const target = patchVersion(basePackage.version);
  const headline = `chore: prepare version ${target}`;
  const commit = JSON.parse(api(`${repository}/git/commits/${pr.head.sha}`));
  const tree: { tree: TreeEntry[]; truncated: boolean } = JSON.parse(
    api(`${repository}/git/trees/${commit.tree.sha}`),
  );
  if (tree.truncated)
    throw new Error("GitHub returned an incomplete root tree");
  const file = tree.tree.find(({ path }) => path === "package.json");
  if (!file || !["100644", "100755"].includes(file.mode)) {
    throw new Error("Expected a regular package.json");
  }
  const blob = JSON.parse(api(`${repository}/git/blobs/${file.sha}`));
  const source = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(Buffer.from(blob.content, "base64"));
  const { updated } = prepareVersionUpdate(source, target);
  let head = pr.head.sha;
  if (source !== updated) {
    const additions = [
      { path: file.path, contents: Buffer.from(updated).toString("base64") },
    ];
    const result = JSON.parse(
      api("graphql", {
        query: `mutation ($input: CreateCommitOnBranchInput!) {
        createCommitOnBranch(input: $input) { commit { oid } }
      }`,
        variables: {
          input: {
            branch: {
              repositoryNameWithOwner: repo,
              branchName: pr.head.ref,
            },
            expectedHeadOid: head,
            message: { headline },
            fileChanges: { additions },
          },
        },
      }),
    );
    head = result.data.createCommitOnBranch.commit.oid;
  } else if (commit.message.split("\n")[0] !== headline) {
    // An ordinary contributor push already triggered pull_request CI.
    console.log(`package.json is already at ${target}.`);
    return;
  }

  // A rerun after a successful commit retries this dispatch on the same SHA.
  api(`${repository}/actions/workflows/ci.yml/dispatches`, {
    ref: "main",
    inputs: { pull_request: number, head_sha: head },
  });
  console.log(`Dispatched CI for PR #${number} at ${head}.`);
}

preparePatch();
