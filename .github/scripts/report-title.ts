import { parseSubject } from "./conventional";
import { api, type PullRequest } from "./github";

const head = process.env.HEAD_SHA;
if (!head || !/^[0-9a-f]{40}$/.test(head))
  throw new Error("Expected exact head SHA");
const repository = `repos/${process.env.GITHUB_REPOSITORY}`;
function status(state: string) {
  api(`${repository}/statuses/${head}`, {
    context: "Conventional PR title",
    state,
    target_url: process.env.RUN_URL,
  });
}

// The workflow sets the status to pending before checkout.
// Status contexts belong to commits. Two open PRs can share the same commit.
let found = false;
for (let page = 1; ; page++) {
  const batch: PullRequest[] = JSON.parse(
    api(`${repository}/pulls?state=open&base=main&per_page=100&page=${page}`),
  );
  if (!Array.isArray(batch))
    throw new Error("Expected a page of open pull requests");
  for (const pr of batch) {
    if (pr.state !== "open" || pr.base.ref !== "main" || pr.head.sha !== head)
      continue;
    found = true;
    if (!parseSubject(pr.title)) {
      status("failure");
      throw new Error(
        "A current PR title does not follow the conventional format",
      );
    }
  }
  if (batch.length < 100) break;
}
if (!found) throw new Error("No open PR to main has this head");
status("success");
