# Contributing to Taube Monitor

Search [GitHub Issues](https://github.com/lorenzh/taube-monitor/issues) for
existing reports. Use the [issue chooser](https://github.com/lorenzh/taube-monitor/issues/new/choose)
to report a bug or propose a feature. Follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Report suspected vulnerabilities through the [Security Policy](SECURITY.md).

## Develop and check your change

Use TypeScript and Bun. See `packageManager` in [package.json](package.json) for
the Bun version. Keep changes compatible with Taube's session watch and turn
streams.

From the repository root, run these commands before opening a pull request.

```sh
bun install --frozen-lockfile
bun run check
bun test
bun run demo
```

For terminal layout changes, check the monitor in a real TTY at narrow and wide
sizes. Run `bun src/cli.ts --demo` for the interactive demo. For Claude Code plugin
changes, see the [plugin checks](README.md#development).

Use synthetic Taube sessions in fixtures, screenshots, and examples. Keep real
session exports, transcripts, credentials, and personal data out of public
issues and pull requests.

## Open a pull request

Start your branch from the latest `main` and open a pull request against
`main`. Describe the change and list the checks you ran. If there is a related
issue, link to it.

Use `type(scope)!: description` in the pull request title. The scope and
`!` are optional. Use one of `feat`, `fix`, `docs`, `style`, `refactor`,
`perf`, `test`, `build`, `ci`, `chore`, or `revert`. Put a space after the
colon and give a short description. Use `!` for a breaking change. GitHub
uses the pull request title as the squash commit subject.

The version bot prepares branches in this repository. For a fork, update
your branch from upstream `main`. Run the following command and commit the
resulting `package.json` change. This example uses a remote named `upstream`
and needs `jq`.

```sh
bun scripts/version.ts write "$(git show upstream/main:package.json | jq -r .version)" patch
```

Use `minor` for a `feat` title, including scoped or breaking features. Use
`patch` for every other title. Check that `CI guard` and
`Conventional PR title` pass on the current pull request head. Recheck after
a title change or a new commit from the version bot. See
[AGENTS.md](AGENTS.md#preparing-a-version) for version preparation details.
