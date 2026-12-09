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

### Taube dependency

The monitor runs the stable `@losoft/taube` dependency when no `taube` is on
`PATH`. The release PR keeps that dependency current: on each refresh the
workflow reads the `latest` tag of `@losoft/taube` on npm. When it is newer
than the `~X.Y.Z` range on `main`, the release commit raises the range to it
and updates `bun.lock` with `bun install --lockfile-only --ignore-scripts`.
The range never moves back, and a prerelease never enters it.

CI checks the release commit with `release-pr.ts verify`. It accepts a raised
range only together with a lockfile that differs from `main` in the
`@losoft/taube` entry and the packages that a Taube package depends on. The
CI run on the release PR then installs from that lockfile, so `bun run check`
and `bun test` run against the new Taube release. A release that needs an
unreleased Taube fails there: publish Taube first, then refresh the release
PR by running **Release** from `main`.

The stream types come from the dev dependency `@losoft/taube-next`, which is
`@losoft/taube` at its `next` tag. The release leaves it alone. Move it with
`bun update @losoft/taube-next` in a normal PR, after Taube publishes a
nightly build that the monitor needs. To publish one early, run **Release**
in the Taube repository with `publish_next` selected.

## Publishing

Before merging the release PR, check that the documentation describes every
change in its release notes: `README.md`, the guides in `docs/` (such as
`docs/terminal-monitor.md` and `docs/claude-code-plugin.md`), and the Claude
Code plugin in `plugins/taube-monitor/`. The plugin ships hooks and no skills.
Fix any gap in a normal PR to `main` first. That push refreshes the release PR.

GitHub holds the `pull_request` workflow runs on the bot-owned release PR
until a maintainer approves them. Before merging, approve and run the waiting
**CI** and **Validate pull request title** runs on the PR. Then wait until
**Build and test** passes on the release commit together with `CI guard` and
`Conventional PR title`. The CI run that the release workflow dispatches
reports `CI guard` but does not add **Build and test** to the PR. A merge
state of `UNSTABLE` with **Build and test** missing means the runs are not
approved yet; `gh run list --branch release/next` lists them as
`action_required`.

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
