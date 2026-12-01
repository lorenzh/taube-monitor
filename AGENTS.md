# Working on Taube Monitor

Use TypeScript and Bun. Keep the monitor compatible with the Taube session watch and turn streams. Use synthetic sessions in fixtures and previews. Run `bun install --frozen-lockfile`, `bun run check`, `bun test`, and `bun run demo` before proposing a change. Verify changes to the terminal layout in a real TTY at narrow and wide sizes.

## Preparing a patch

Each pull request to `main` advances the patch version in `package.json`. The
prepare job updates same-repository branches and dispatches CI on the prepared
commit. For a fork, run the following command and commit the updated manifest.
If another change merges first, update the branch from `main` and rerun CI.
Use `CI guard` as the required status on the current pull request head.

```sh
bun scripts/version.ts write "$(git show upstream/main:package.json | jq -r .version)"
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
