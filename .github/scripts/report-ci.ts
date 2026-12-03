import { api, type PullRequest } from "./github";

function reportCI() {
  const {
    GITHUB_REPOSITORY,
    HEAD_SHA,
    PR,
    HEAD_REPO,
    HEAD_OWNER,
    HEAD_BRANCH,
  } = process.env;
  if (!GITHUB_REPOSITORY || !HEAD_SHA || !/^[0-9a-f]{40}$/.test(HEAD_SHA)) {
    throw new Error("Expected repository and head SHA");
  }
  const repository = `repos/${GITHUB_REPOSITORY}`;
  let candidates: PullRequest[];
  if (process.env.GITHUB_EVENT_NAME === "workflow_dispatch") {
    if (!PR || !/^[1-9]\d*$/.test(PR)) {
      throw new Error("Expected pull request number");
    }
    candidates = [JSON.parse(api(`${repository}/pulls/${PR}`))];
  } else {
    // Fork workflow runs may omit their associated pull request numbers.
    if (!HEAD_REPO || !HEAD_OWNER || !HEAD_BRANCH) return;
    const query = new URLSearchParams({
      state: "open",
      base: "main",
      head: `${HEAD_OWNER}:${HEAD_BRANCH}`,
    });
    candidates = JSON.parse(api(`${repository}/pulls?${query}`));
  }
  const headRepo =
    process.env.GITHUB_EVENT_NAME === "workflow_dispatch"
      ? GITHUB_REPOSITORY
      : HEAD_REPO;
  const pr = candidates.find(
    (candidate) =>
      candidate.state === "open" &&
      candidate.base.ref === "main" &&
      candidate.head.sha === HEAD_SHA &&
      candidate.head.repo?.full_name === headRepo,
  );
  if (!pr) {
    console.log("The pull request was closed, retargeted, or updated.");
    return;
  }

  const state = process.env.RESULT === "success" ? "success" : "failure";
  api(`${repository}/statuses/${HEAD_SHA}`, {
    context: "CI guard",
    state,
    target_url: process.env.RUN_URL,
  });
}

reportCI();
