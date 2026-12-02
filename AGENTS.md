# Working on Taube Monitor

Use TypeScript and Bun. Keep the monitor compatible with the Taube session watch and turn streams. Use synthetic sessions in fixtures and previews. Run `bun install --frozen-lockfile`, `bun run check`, `bun test`, and `bun run demo` before proposing a change. Verify changes to the terminal layout in a real TTY at narrow and wide sizes.

## Squash merges to main

Use `type(scope)!: description` for PR titles. The scope and `!` are optional.
Use one of `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, or `revert`.
Use a space after the colon and give a nonblank description.
In the squash commit subject, `!` before the colon marks a breaking change, as in `fix(cli)!: reject empty input`.
The release notes label that entry **Breaking**. The type still selects the bump. For example, `feat!:` selects minor and `fix!:` selects patch.
Keep the PR title as the squash subject. Topic commits can use WIP subjects.

Use this rollout for both repositories.

1. Enable squash merges. Disable merge commits and rebase merges.
   Set `squash_merge_commit_title=PR_TITLE`.
   GitHub lets the merger edit the subject. Keep the default subject in the merge dialog.
2. Require a PR for every update to `main`, including administrator updates.
3. Merge the workflow rollout using the existing `CI guard` and a conventional title.
   The new trusted workflows first become available on `main`.
4. Edit a test PR title from valid to invalid and back without pushing.
   Read `GET /repos/{owner}/{repo}/commits/{head_sha}/status` after each edit.
   Check the `Conventional PR title` context for failure and then success.
   The status must appear on the PR head even when the head SHA stays the same.
   Check a bot-prepared head too. Require that exact context and keep `CI guard`.
   Select GitHub Actions as the source. Refresh existing PRs by editing their titles.

The read-only title workflow runs on the trusted base. Its run name carries the PR head SHA.
A separate trusted workflow posts the commit status and checks current titles for that SHA.
The prepare job dispatches the reporter for heads it creates.
If a pre-rollout run prepares a new head, dispatch `pr-title-status.yml` on `main` with that `head_sha`.
After a title edit, wait for the reporter for that edit before merging.
GitHub can show the previous status until the reporter starts.
PRs with the same head SHA share one title status. Closing a PR with an invalid title can leave that status failed.
Edit the remaining PR's title to refresh the status on the same SHA.

## Preparing a version

Start feature PR titles with `feat:` or `feat(scope):` for a minor bump.
The prefixes `feat!:` and `feat(scope)!:` also select a minor bump.
All other titles select a patch bump. Both bumps use the version on `main`.

The prepare job updates same-repository branches and dispatches CI.
Both jobs read the current PR title. If you edit it, check CI on the current head.
If its signed version-only commit is still at the head, the prepare job can
lower a minor bump. If the job reports a newer version, review and update it
manually.

For a fork, update your branch from `main`. Run the command with `minor` for a
feature PR or `patch` for any other PR. Commit and push `package.json`.
If a title edit changes a fork PR from minor to patch, review the version and
edit it by hand. The command refuses to lower a version.
If another change merges first, update your branch from `main` and rerun CI.

```sh
bun scripts/version.ts write "$(git show upstream/main:package.json | jq -r .version)" patch
```

## Publishing to npm

On a push to `main`, `prepare-patch.yml` compares the npm tarballs from both
ends of the push. Changes to packed source, runtime metadata or install hooks
trigger publication. Root README, version and development-only changes skip
publication, so npm versions can have gaps.

Configure the GitHub Actions trusted publisher for `@losoft/taube-monitor`
with repository `lorenzh/taube-monitor`, workflow filename `prepare-patch.yml`,
direct publish permission and an empty environment field. Only the publish job
requests an OIDC token. It verifies the SHA-512 integrity of the tested tarball
before publishing and waits up to ten minutes for public registry confirmation.

Rerun the publish job on the original push after a timeout. Matching integrity
completes the run. A different tarball at the same version requires a new patch.
Older releases use the `backfill` tag to preserve `latest`.

## GitHub Releases

After npm confirms the tarball, the release job creates `v<version>` at the original push SHA.
A skipped npm publish also skips the release job. Rerunning the publish job runs its dependent release job.
If only the GitHub step failed, rerun the release job on the original push.

Notes cover first-parent commits since the nearest earlier stable GitHub Release on that history.
Without an earlier release, notes start after `f9c82fd` (the pre-rollout main commit).
Skipped documentation changes appear in the next release. Legacy subjects appear under “Other changes”.
A retry follows the tag to its commit and checks that commit against the original push SHA.
GitHub can report a branch name in `target_commitish` for an existing tag.
The retry also checks the release metadata and original notes. A conflict stops the job for manual review.

Temporary pull request title verification.
