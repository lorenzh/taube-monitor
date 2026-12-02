import {
  nextVersion,
  prepareVersionUpdate,
  releaseKind,
} from "../../scripts/version";
import { api, decodeContent, type PullRequest, packageSource } from "./github";

const repo = process.env.GITHUB_REPOSITORY;
const number = process.env.PR;

interface TreeEntry {
  path: string;
  mode: string;
  sha: string;
}

interface Commit {
  author: { email: string };
  committer: { email: string };
  message: string;
  parents: { sha: string }[];
  tree: { sha: string };
  verification: { verified: boolean };
}

const actionsBot = "41898282+github-actions[bot]@users.noreply.github.com";

function rootTree(repository: string, sha: string): TreeEntry[] {
  const tree: { tree: TreeEntry[]; truncated: boolean } = JSON.parse(
    api(`${repository}/git/trees/${sha}`),
  );
  if (tree.truncated)
    throw new Error("GitHub returned an incomplete root tree");
  return tree.tree;
}

function versionCommitMessage(version: string) {
  return `chore: prepare version ${version}`;
}

function preparationNote(pr: string) {
  return `Prepared by Taube Monitor for PR #${pr}.`;
}

function autoPreparedMinor(
  repository: string,
  commit: Commit,
  tree: TreeEntry[],
  file: TreeEntry,
  source: string,
  minor: string,
  patch: string,
  pr: string,
) {
  if (
    JSON.parse(source).version !== minor ||
    commit.author.email !== actionsBot ||
    ![actionsBot, "noreply@github.com"].includes(commit.committer.email) ||
    !commit.verification.verified ||
    commit.message.trimEnd() !==
      `${versionCommitMessage(minor)}\n\n${preparationNote(pr)}` ||
    commit.parents.length !== 1
  ) {
    return false;
  }

  const parent: Commit = JSON.parse(
    api(`${repository}/git/commits/${commit.parents[0].sha}`),
  );
  const parentTree = rootTree(repository, parent.tree.sha);
  const parentEntries = new Map(parentTree.map((entry) => [entry.path, entry]));
  const parentFile = parentEntries.get(file.path);
  if (
    !parentFile ||
    parentTree.length !== tree.length ||
    !tree.every((entry) => {
      const previous = parentEntries.get(entry.path);
      return (
        previous?.mode === entry.mode &&
        (entry.path === file.path || previous.sha === entry.sha)
      );
    })
  ) {
    return false;
  }

  const parentSource = decodeContent(
    JSON.parse(api(`${repository}/git/blobs/${parentFile.sha}`)),
  );
  if (parentSource === source) return false;
  // The correction must also preserve any newer version from the parent.
  prepareVersionUpdate(parentSource, patch);
  return prepareVersionUpdate(parentSource, minor).updated === source;
}

function prepareVersion() {
  if (!repo || !number || !/^[1-9]\d*$/.test(number)) {
    throw new Error("Expected repository and pull request number");
  }

  const repository = `repos/${repo}`;
  const pr: PullRequest = JSON.parse(api(`${repository}/pulls/${number}`));
  if (pr.state !== "open" || pr.base.ref !== "main") return;
  const kind = releaseKind(pr.title);
  if (pr.head.repo?.full_name !== repo) {
    console.log(
      `For a fork, update your branch from main. Run bun scripts/version.ts write <main-package-version> ${kind}, commit package.json, and push to your fork.`,
    );
    return;
  }
  if (pr.head.ref === "main" || pr.head.ref.startsWith("refs/")) {
    throw new Error("Expected a topic branch");
  }

  const basePackage = JSON.parse(packageSource(repository, pr.base.sha));
  const target = nextVersion(basePackage.version, kind);
  const headline = versionCommitMessage(target);
  const commit: Commit = JSON.parse(
    api(`${repository}/git/commits/${pr.head.sha}`),
  );
  const tree = rootTree(repository, commit.tree.sha);
  const file = tree.find(({ path }) => path === "package.json");
  if (!file || !["100644", "100755"].includes(file.mode)) {
    throw new Error("Expected a regular package.json");
  }
  const source = decodeContent(
    JSON.parse(api(`${repository}/git/blobs/${file.sha}`)),
  );
  const minor = nextVersion(basePackage.version, "minor");
  const replaceVersion =
    kind === "patch" &&
    autoPreparedMinor(
      repository,
      commit,
      tree,
      file,
      source,
      minor,
      target,
      number,
    )
      ? minor
      : undefined;
  const { updated } = prepareVersionUpdate(source, target, replaceVersion);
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
            message: { headline, body: preparationNote(number) },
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
  api(`${repository}/actions/workflows/pr-title-status.yml/dispatches`, {
    ref: "main",
    inputs: { head_sha: head },
  });
  api(`${repository}/actions/workflows/ci.yml/dispatches`, {
    ref: "main",
    inputs: { pull_request: number, head_sha: head },
  });
  console.log(`Dispatched CI for PR #${number} at ${head}.`);
}

prepareVersion();
