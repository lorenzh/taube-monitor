# Contributing to Taube Monitor

Search [GitHub Issues](https://github.com/lorenzh/taube-monitor/issues) for
existing reports. Use the [issue chooser](https://github.com/lorenzh/taube-monitor/issues/new/choose)
to report a bug or propose a feature. Follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Report suspected vulnerabilities through the [Security Policy](SECURITY.md).

## Develop and check your change

Use TypeScript, Bun and Node.js 22.13 or newer. See `packageManager` in [package.json](package.json) for
the Bun version. Follow the [Taube compatibility policy](docs/development/README.md#taube-compatibility-policy)
when changing how the monitor reads session watch or turn streams. The [architecture overview](docs/development/architecture.md) shows
which module owns what. The [development guide](docs/development/README.md)
explains how to run the monitor against live Taube sessions, what to test and
which conventions apply.

From the repository root, run these commands before opening a pull request.

```sh
bun install --frozen-lockfile
bun run check
bun test
bun run demo
```

Biome limits cognitive complexity to 15 per function. If a function exceeds the
limit, split it into smaller functions. Keep the rule free of suppressions.

For terminal layout changes, check the monitor in a real TTY at narrow and wide
sizes. Run `bun src/cli.ts --demo` for the interactive demo. See
[the sizes and views to check](docs/development/README.md#check-a-layout-change-in-a-terminal).
For Claude Code plugin changes, see the
[plugin checks](docs/development/README.md#claude-code-plugin-checks).

Use synthetic Taube sessions in fixtures, screenshots, and examples. Keep real
session exports, transcripts, credentials, and personal data out of public
issues and pull requests. See
[how to record a synthetic fixture](docs/development/README.md#synthetic-fixtures).

## Open a pull request

Start your branch from the latest `main` and open a pull request against
`main`. Describe the change and list the checks you ran. If there is a related
issue, link to it.

Use `type(scope)!: description` in the pull request title. The scope and
`!` are optional. Use one of `feat`, `fix`, `docs`, `style`, `refactor`,
`perf`, `test`, `build`, `ci`, `chore`, or `revert`. Put a space after the
colon and give a short description. Use `!` for a breaking change. GitHub
uses the pull request title as the squash commit subject.

Leave the package version, Claude plugin version, and changelog to the
[release workflow](docs/development/releasing.md#release-pull-request). Check that `CI guard` and
`Conventional PR title` pass on the current pull request head. Recheck after
a title change or a new commit.
