---
title: Releasing
description: Maintainer procedures for the pull request title check, the release pull request and publishing.
tags: [development, release]
keywords: [squash merge, PR title, release PR, changelog, npm, publishing, next]
---

# Releasing Taube Monitor

Maintainer procedures for the title check, release PR and publishing.

## Squash merges to main

Use `type(scope)!: description` for PR titles. The scope and `!` are optional.
Use one of `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, or `revert`.
Use a space after the colon and give a nonblank description.
In the squash commit subject, `!` before the colon marks a breaking change, as in `fix(cli)!: reject empty input`.
The release notes label that entry **Breaking**.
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

The `pull_request` title workflow signals the reporter without a checkout.
The reporter runs from `main`.
It gets the PR head SHA from the `workflow_run` metadata.
It checks every open PR to `main` that shares that SHA.
The release workflow dispatches the reporter for heads it creates.
After a title edit, wait for the reporter for that edit before merging.
GitHub can show the previous status until the reporter starts.
PRs with the same head SHA share one title status. Closing a PR with an invalid title can leave that status failed.
Edit the remaining PR's title to refresh the status on the same SHA.

## Release pull request

Leave versions and `CHANGELOG.md` to the release workflow. Each push to `main`
refreshes the same bot-owned PR from `release/next`. The PR contains the next
version and notes for every change since the last published release. The
workflow dispatches CI and title checks only when the release has notes.
A PR with an empty release range stays a draft.

To change the next version, run **Release** from `main` with `bump` set to
`patch`, `minor`, or `major`. The selection persists on the release branch
until merge. Run the workflow with the default `patch` to reset the selection.

Require branches to be up to date before merging to `main`, and enable **Allow
GitHub Actions to create and approve pull requests** in the repository Actions
settings. Use squash merges and keep `release/next` reserved for the workflow.
When deploying this workflow, update any open PR branches that still carry an
old automatic version bump.

### Pre-merge Node validation

For the Node migration, obtain an explicit positive review from a different
model family for opening a validation-only PR. Record that decision against
the candidate commit. Opening the PR runs ordinary `pull_request` **CI**.
It gives no approval to merge or publish.

1. Match the current PR head to **Pack PR candidate** in that run. It builds
   the head commit once with the checkout version and `next` dependency.
   The job stamps `gitHead` in the disposable checkout and uploads
   `taube-monitor-pr-<head SHA>-<pack attempt>`. A rerun of just a failed
   consumer uses the original pack job's artifact.
2. Compare the artifact name, full head SHA and `sha512-` value in the pack
   summary and both **Verify PR candidate / Node consumer** summaries
   (`ubuntu-latest` and `windows-latest`). To check a download, unpack the
   Actions zip, run `tar -xOf taube-monitor.tgz package/package.json | jq .gitHead`
   and compare `openssl dgst -sha512 -binary taube-monitor.tgz | openssl base64 -A`
   with the text after `sha512-`. The digest covers the original tgz.
3. Have an independent reviewer accept the evidence for that SHA and digest.
   Check the Node 22.13.0 logs for the Linux PTY and native Windows ConPTY
   demo frames, `q` and exit 0, the JSON report and non-terminal rejection,
   plus the Windows npm shim, literal arguments and reversed PATHEXT check.
   Record the review against the run and both job links. Missing Windows
   evidence blocks merge. A new head or different archive needs fresh evidence.
4. Require the current PR's **Check and test**, both consumers, `CI guard`,
   `Conventional PR title` and all other required checks to pass before merge.
   Only the PR run supplies this validation. The separate release workflow
   builds its own archive and never takes a PR artifact as input.

### Packing and verifying the Node CLI

For a local archive, run `bun install --frozen-lockfile` and `npm pack`.
The `prepack` hook calls `bun run build`. It checks the Node shebang
and the version embedded in `dist/cli.js` against the current manifest.
Local archives keep the checkout version and the development dependency.

The release job stamps the release version and `gitHead`. It installs locked
build dependencies first, applies the Taube policy below and runs the same
build before `npm pack --ignore-scripts`. Linux and Windows consumers verify
the SHA-512 digest of `taube-monitor.tgz` before installing with scripts
disabled. Both run Node 22.13.0 without Bun, exercise the demo in a PTY or
ConPTY, and check installed and external Taube selection. Publication waits
for both and uses the original archive. Normalize only extracted copies.

### Taube dependency

`main` depends on `"@losoft/taube": "next"`, the nightly build of Taube. Users
never get it: when a stable release is published, the pack job runs
`.github/scripts/taube-dependency.ts`, which reads the `latest` tag of
`@losoft/taube` on npm and replaces `next` with `~X.Y.Z` in the packed
`package.json`. The commit on `main` keeps `next`, so nothing has to be reset
after a release. The smoke test installs the packed monitor with npm and
checks that it resolved that Taube release. A build published to the
monitor's `next` tag keeps the dependency on `next`.

CI on the release PR runs against the nightly build in the lockfile, not the
stable Taube that the release will pin. Before merging, make sure that the
latest Taube release has what the release needs: when the monitor relies on
an unreleased Taube change, release Taube first. To get a newer nightly build
into the lockfile, run **Release** in the Taube repository with `publish_next`
selected, then `bun update @losoft/taube` in a normal PR.

## Publishing

Before merging the release PR, check that the documentation describes every
change in its release notes: `README.md`, the guides in `docs/` (such as
`docs/terminal-monitor.md` and `docs/claude-code-plugin.md`), and the Claude
Code plugin in `plugins/taube-monitor/`. The plugin ships hooks and no skills.
Fix any gap in a normal PR to `main` first. That push refreshes the release PR.

GitHub holds the `pull_request` workflow runs on the bot-owned release PR
until a maintainer approves them. Before merging, approve and run the waiting
**CI** and **Validate pull request title** runs on the PR. Then wait until
the PR-triggered **Check and test** job in **CI** succeeds, and `CI guard`
and `Conventional PR title` pass for the release head SHA. The CI run
dispatched by the release workflow can report `CI guard` before the PR-triggered
job runs. If **Check and test** is missing from the PR, run
`gh run list --branch release/next` and look for runs marked `action_required`.

Merge the release PR when the notes and required statuses are ready.
`prepare-patch.yml` packs and smoke-tests the exact release commit, publishes
`@losoft/taube-monitor`, verifies its SHA-512 integrity, and creates the GitHub
Release with the changelog text from that commit. It then opens the next
patch PR. Wait for successful publication before preparing a second release.

The **Release** workflow runs a nightly build at 02:17 UTC. It publishes
`X.Y.Z-next.N` to `@losoft/taube-monitor@next` when `main` has a new source commit.
`X.Y.Z` is the next patch and `N` is the workflow run number. The workflow
skips a commit already on `next` and a commit that publishes a stable release.

To publish `next` early, run **Release** from `main` with `publish_next`
selected, or run this command:

```sh
gh workflow run prepare-patch.yml --ref main -f publish_next=true
```

This mode leaves the release PR and npm `latest` tag alone. To change the
release PR version, leave `publish_next` cleared and select a `bump`.

Keep `prepare-patch.yml` configured as the npm trusted publisher workflow,
with direct publish permission and no environment name. Only the npm publish
job requests an OIDC token. Rerun a failed job on the original release commit
to retry with the same artifact or finish creating the GitHub Release.
