import { execFileSync } from "node:child_process";
import { headings, parseSubject } from "./conventional";

// Last main commit before this release policy. Include skipped merges from rollout.
export const rolloutBase = "f9c82fd65ef39677c34293cbf644b80dcee6654b";
const shaPattern = /^[a-f0-9]{40}$/;
const versionTag = /^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/;

interface Release {
  tag_name: string;
  name: string;
  draft: boolean;
  prerelease: boolean;
  body: string;
}

type Request = (
  path: string,
  body?: unknown,
  allowMissing?: boolean,
) => Promise<unknown>;

function git(...args: string[]) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  }).trimEnd();
}

async function releaseList(request: Request) {
  const releases: Release[] = [];
  for (let page = 1; ; page++) {
    const batch = (await request(
      `releases?per_page=100&page=${page}`,
    )) as Release[];
    releases.push(...batch);
    if (batch.length < 100) return releases;
  }
}

async function remoteTag(request: Request, tag: string) {
  type ObjectRef = { type: string; sha: string };
  const ref = (await request(`git/ref/tags/${tag}`, undefined, true)) as
    | { object: ObjectRef }
    | undefined;
  if (!ref) return;
  let object = ref.object;
  while (object.type === "tag" && shaPattern.test(object.sha)) {
    const annotated = (await request(`git/tags/${object.sha}`)) as {
      object: ObjectRef;
    };
    object = annotated.object;
  }
  if (object.type !== "commit" || !shaPattern.test(object.sha))
    throw new Error("Tag must resolve to a commit");
  return object.sha;
}

function markdown(value: string) {
  return value
    .replace(
      /[&<>]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c,
    )
    .replace(/[\\`*_{}[\]()~|]/g, "\\$&");
}

export function notes(base: string, head: string) {
  const groups = new Map<string, string[]>();
  const entries = git(
    "log",
    "--first-parent",
    "--reverse",
    "--format=%H %s",
    `${base}..${head}`,
  );
  for (const line of entries ? entries.split("\n") : []) {
    const sha = line.slice(0, 40);
    const subject = line.slice(41);
    const parsed = parseSubject(subject);
    const heading = parsed ? headings[parsed.type] : "Other changes";
    const breaking = parsed?.breaking ? "**Breaking** " : "";
    const scope = parsed?.scope ? `**${markdown(parsed.scope)}** · ` : "";
    const items = groups.get(heading) ?? [];
    items.push(
      `- ${breaking}${scope}${markdown(parsed?.description ?? subject)} (${sha.slice(0, 8)})`,
    );
    groups.set(heading, items);
  }
  const sections = [...Object.values(headings), "Other changes"]
    .filter((h) => groups.has(h))
    .map((h) => `## ${h}\n\n${groups.get(h)?.join("\n")}`);
  // Preserve the original range if an older release is backfilled before a retry.
  return [...sections, `<!-- release-range: ${base}..${head} -->`].join("\n\n");
}

export async function createRelease(
  version: string,
  head: string,
  request: Request,
  bootstrap = rolloutBase,
  approvedNotes?: string,
) {
  const tag = `v${version}`;
  if (
    !versionTag.test(tag) ||
    !shaPattern.test(head) ||
    git("rev-parse", "HEAD") !== head
  )
    throw new Error(
      "Expected confirmed stable version and exact push checkout",
    );
  const releases = await releaseList(request);
  const existing = releases.find((r) => r.tag_name === tag);
  // For an existing tag, GitHub ignores the release creation hint target_commitish.
  const target = await remoteTag(request, tag);
  if (target !== undefined && target !== head)
    throw new Error(`${tag} points to a different commit`);

  const history = git("rev-list", "--first-parent", `${head}^`).split("\n");
  let base: string | undefined;
  if (existing) {
    base = /<!-- release-range: ([a-f0-9]{40})\.\.([a-f0-9]{40}) -->$/.exec(
      existing.body ?? "",
    )?.[1];
    if (
      target !== head ||
      !base ||
      !history.includes(base) ||
      existing.draft ||
      existing.prerelease ||
      existing.name !== tag ||
      existing.body !== (approvedNotes ?? notes(base, head))
    ) {
      throw new Error(
        `Existing release ${tag} differs from the confirmed release`,
      );
    }
    return;
  }

  const released = new Set(
    releases
      .filter((r) => !r.draft && !r.prerelease && versionTag.test(r.tag_name))
      .map((r) =>
        git("rev-parse", "--verify", `refs/tags/${r.tag_name}^{commit}`),
      ),
  );
  base = history.find((commit) => released.has(commit)) ?? bootstrap;
  if (!history.includes(base))
    throw new Error("No reachable release or rollout baseline");
  const body = approvedNotes ?? notes(base, head);
  // Claim the ref without force. On a conflict, a retry verifies the winner.
  if (!target)
    await request("git/refs", { ref: `refs/tags/${tag}`, sha: head });
  await request("releases", {
    tag_name: tag,
    target_commitish: head,
    name: tag,
    body,
    make_latest: "legacy",
  });
  if ((await remoteTag(request, tag)) !== head)
    throw new Error("Released tag moved");
}

if (import.meta.main) {
  const { GH_TOKEN, GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_SHA, VERSION } =
    process.env;
  if (
    !GH_TOKEN ||
    !GITHUB_API_URL ||
    !GITHUB_REPOSITORY ||
    !GITHUB_SHA ||
    !VERSION
  )
    throw new Error("Missing GitHub release environment");
  await createRelease(
    VERSION,
    GITHUB_SHA,
    async (path, body, allowMissing) => {
      const response = await fetch(
        `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`,
        {
          method: body === undefined ? "GET" : "POST",
          headers: {
            Authorization: `Bearer ${GH_TOKEN}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        },
      );
      if (allowMissing && response.status === 404) return undefined;
      if (!response.ok)
        throw new Error(`GitHub ${path}: HTTP ${response.status}`);
      return response.json();
    },
    rolloutBase,
    process.env.RELEASE_NOTES,
  );
}
