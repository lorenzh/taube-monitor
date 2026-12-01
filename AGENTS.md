# Working on Taube Monitor

Use TypeScript and Bun. Keep the monitor compatible with the Taube session watch and turn streams. Use synthetic sessions in fixtures and previews. Run `bun install --frozen-lockfile`, `bun run check`, `bun test`, and `bun run demo` before proposing a change. Verify changes to the terminal layout in a real TTY at narrow and wide sizes.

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
Use `CI guard` as the required status on the current pull request head.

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
