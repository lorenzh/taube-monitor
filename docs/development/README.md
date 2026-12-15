---
title: Development
description: Run the monitor against sample and live Taube sessions, test a change, record synthetic fixtures and follow the code conventions.
tags: [development, terminal, plugin, testing]
keywords: [demo, watch mode, live sessions, Taube checkout, Taube home, checks, tests, fixtures, terminal sizes, conventions, validation, Claude Code]
---

# Development

See the [contribution guide](../../CONTRIBUTING.md) for pull request rules and
the [architecture overview](architecture.md) for the modules. Maintainers
release with the [release guide](releasing.md).

## Monitor checks

Use Node.js 22.13 or newer and the Bun version in `package.json`.
Install the locked dependencies with `--frozen-lockfile`. Bun’s `--watch` flag
restarts the command when source files change. The monitor’s `--demo` flag
uses sample sessions.

```sh
bun install --frozen-lockfile
bun --watch src/cli.ts --demo
```

Quit the terminal demo with `q`. Run the remaining checks. The `demo` script
prints a report from sample events.

```sh
bun run check
bun test
bun run demo
bun run build
node dist/cli.js report --json examples/watch.ndjson
```

The monitor needs a terminal on stdin and stdout. Without one, `--demo` prints
`Monitor requires a terminal on stdin and stdout.` and exits with status 1.
`bun run demo` needs no terminal.

## Run against live sessions

The demo starts no Taube command. To exercise the Taube streams, replies,
interrupts and stops, run the monitor from the checkout against a real Taube.

```sh
bun src/cli.ts
```

The [architecture overview](architecture.md#how-the-monitor-finds-taube) has
the lookup rules. This command prints the Taube command line that the
monitor would run.

```sh
bun -e 'import { resolveTaube } from "./src/taube/resolve.ts"; console.log(resolveTaube(process.env))'
```

### An installed Taube

Put the installed `taube` on `PATH`. The monitor prefers it over its own
dependency. Without a `taube` on `PATH`, the monitor runs the `@losoft/taube`
version from `node_modules` with `node`. `package.json` gives its version
range.

### A local Taube checkout

Build the checkout as its own development guide says. Then put a `taube`
command that runs the build first on `PATH`. A small wrapper script works.

```sh
mkdir -p /tmp/taube-dev
printf '#!/bin/sh\nexec node /path/to/taube/dist/cli.js "$@"\n' > /tmp/taube-dev/taube
chmod +x /tmp/taube-dev/taube
PATH="/tmp/taube-dev:$PATH" bun src/cli.ts
```

Session details need a Taube with `sessions turns --watch`. Interrupt and send
needs Taube 0.7.0 or later.

### A separate Taube home

Set `LOSOFT_TAUBE_HOME` to keep test sessions, monitor settings and themes
away from `~/.taube`. The monitor passes the variable to every Taube command.

```sh
export LOSOFT_TAUBE_HOME=/tmp/taube-home
bun src/cli.ts
```

With a custom home, the monitor first checks the Taube build. It starts when
`taube --version` prints 0.1.9 or later, or when `taube --print-home` prints
the configured path. Otherwise it exits with
`Taube could not verify the configured home.` A development build of Taube
with another version format must support `--print-home`.

### Sessions without a model

Taube's `taube-test-acp` adapter answers without a model, credentials or
network. It is installed with the dependency in `node_modules/.bin`. Register
it in the separate home and dispatch to it. In a plain terminal, Taube needs a
caller identity.

```sh
export LOSOFT_TAUBE_HOME=/tmp/taube-home
export PATH="$PWD/node_modules/.bin:$PATH"
taube registry add local-echo --argv "$(command -v taube-test-acp)"
taube dispatch local-echo --prompt 'Hello' --request-id sample-echo \
  --dispatcher sample-lead --caller-harness example --caller-session-id sample-caller
bun src/cli.ts
```

The session appears under **Finished sessions**. Taube's CLI guide describes
[scenario files](https://github.com/lorenzh/taube/blob/main/docs/cli.md#test-with-a-local-acp-adapter)
for delays, streamed chunks, errors and permission requests.

## Test a change

`bun test` runs the files in `test/`. Run one file with
`bun test test/<name>.test.ts`.

- A bug fix adds a test that fails without the fix.
- A feature adds tests for each new behaviour. If it draws something, test it
  at a narrow and a wide size.
- A change that reads a new field of a Taube record also tests a record
  without that field. Older Taube versions do not send it.
- A change to the watch or turn parsing tests invalid input too.

### Taube compatibility policy

Each stable monitor release supports the Taube version selected at pack time
and later patches in that minor line. The pack job reads npm's stable
`latest` tag and writes `~X.Y.Z` into the package it ships. Its smoke test
installs the tarball, checks the resolved Taube version and runs a report.
Monitor builds published under `next` keep the `next` dependency.

When a user has `taube` on `PATH`, apply the
[feature requirements](../troubleshooting.md#which-taube-version-each-feature-needs).
Where the table gives a command or protocol, check that capability and its
output. Keep supported features available on older CLIs and make unavailable
actions clear. Local monitoring continues if host discovery is unavailable
or a remote host speaks an incompatible protocol. Raising a feature minimum
requires an explicit change to the table and a release note.

Record the required Taube milestone in the monitor milestone description.
For Monitor 0.10.0 (milestone 4) the pairing is “Remote hosts; needs Taube 0.7.0”.
This milestone can ship independently of Taube 0.8.0. For additive stream
changes, Monitor can first land compatibility checks and reader tests against
its locked Taube package. Taube then verifies the wire contract and publishes
the package with the new records. After publication, update Monitor's Taube
dependency and lockfile, verify integration, and test older records with the
new fields absent. Track display changes separately. Publish the required
stable Taube before releasing Monitor. Run the blocking checks below and verify
the packed monitor with the stable dependency. The pack step updates the
shipped range automatically.

### Check against Taube main

On `main`, the monitor depends on `@losoft/taube` at its `next` tag, Taube's
nightly build. Monitor and Claude Code hook code import the stream contract
with `import type`. At runtime both read and validate JSON from the selected
Taube CLI, so an older CLI can still supply compatible records even if its
package lacks the `@losoft/taube/contract` export. See
[Reading the Taube streams](architecture.md#reading-the-taube-streams).

The monitor runs the bundled CLI when no `taube` is on `PATH`. The lockfile
pins one nightly build. Move it to the newest one with
`bun update @losoft/taube`. A stable release replaces `next` with the latest
stable Taube in the published package; see the
[release guide](releasing.md#taube-dependency).

Blocking CI uses the frozen lockfile for checks, tests and the demo.
The separate **Taube main** workflow runs `bun run check`
and `bun test` with a Taube built from its `main` branch on every pull request.
It reports whether the monitor still works with the unreleased Taube. Its
result does not enter `CI guard` and does not block a merge.

Run the same check with a Taube checkout:

```sh
sh .github/scripts/taube-main.sh /path/to/taube
```

The script builds and packs the checkout and installs the package into
`node_modules` without changing `package.json` or the lockfile. Afterwards,
`bun install --frozen-lockfile` restores the locked nightly build.

A failure means that a stream type changed in Taube. Adapt the monitor in the
pull request that updates the nightly build in the lockfile, and keep older
Taube CLIs working: the `taube` on `PATH` and the stable Taube of a release can
be older than the nightly build.

### Test terminal output

Most tests need no terminal. They call the render function with a size and
compare the returned frame. `Bun.stripANSI` removes the colours. This helper
is from `test/dashboard.test.ts`.

```ts
function screen() {
  const dashboard = createDashboard({ dateTimeFormat: "en-US" });
  return {
    key: dashboard.key,
    isSearching: dashboard.isSearching,
    draw(sessions: MonitorSession[] = [done, active], columns = 84, rows = 22) {
      return Bun.stripANSI(
        dashboard.render(sessions, "Offline", columns, rows, now),
      );
    },
  };
}
```

This test from `test/groups.test.ts` draws the list at five widths and checks
that no line is wider than the terminal.

```ts
test("groups fit narrow and wide terminals", async () => {
  const sessions = await watched([...parser, ...docs, single]);
  for (const width of [40, 60, 80, 100, 160]) {
    const frame = screen().draw(sessions, width, 24);
    for (const line of frame.split("\n"))
      expect(Bun.stringWidth(line)).toBeLessThanOrEqual(width);
    expect(frame).toContain("∥ cmp");
  }
});
```

Follow the same pattern.

- Pass a fixed `now` and a fixed date format, so times do not depend on the
  machine.
- Send keys with `dashboard.key("right")` and draw again to test navigation.
- Measure width with `widthOf` from `src/terminal-chrome.ts`, not with `length`.
- To test the command line, start `src/cli.ts` as a child process with its own
  `HOME`, `LOSOFT_TAUBE_HOME` and `XDG_CONFIG_HOME`, as `test/cli.test.ts`
  does.
- To test a Taube stream, pass a `spawn` function to `createTurnReader` that
  prints a recorded file, as `test/interrupt.test.ts` does.

### Check a layout change in a terminal

Tests do not replace a look at the real screen. Run
`bun src/cli.ts --demo` in a real terminal and resize it.

The code has no single narrow or wide size. Layouts change at several widths,
for example at 100 and 120 columns in group details and at 86 columns in the
shortcut help. The design mockups are drawn at 78, 90, 110 and 124 columns.
Check a width below and a width above every threshold that your change
touches, and include 78 and 124 columns. Also check a short terminal, such as
20 rows.

Check the views that your change can reach:

- the session list with a group, folded and unfolded;
- session details at the top (Home) and in the timeline;
- group details in **Overview** and **Compare**;
- the shortcut help (`?`) and the settings dialog (F2);
- the reply input (`r`) and the stop confirmation (F3).

Give the sizes you checked in the pull request.

## Synthetic fixtures

Fixtures, examples, screenshots and mockups contain synthetic sessions only.
The [contribution guide](../../CONTRIBUTING.md#develop-and-check-your-change)
has the rule.

| Path | Content |
| --- | --- |
| `examples/watch.ndjson` | Watch events for `bun run demo` and the report tests. |
| `test/fixtures/taube-interrupt/*-watch.ndjson` | `taube sessions watch` output for one run. |
| `test/fixtures/taube-interrupt/*-snapshots.ndjson` | `taube sessions turns --watch` output for the same run. |
| `test/fixtures/taube-interrupt/*-send.ndjson` | The JSON line that `taube sessions send --interrupt` printed. |

To record a new fixture, use a [separate Taube home](#a-separate-taube-home)
and the [test adapter](#sessions-without-a-model) with a scenario file. Start
the watch before the dispatch.

```sh
taube sessions watch --all > sample-watch.ndjson &
taube dispatch local-echo --prompt 'Hello' --request-id sample-echo \
  --dispatcher sample-lead --caller-harness example --caller-session-id sample-caller
kill %1
taube sessions turns ID --all > sample-snapshots.ndjson
```

Take `ID` from the `id` field of the recorded session. Then replace what the
recording took from your machine:

- session IDs and ACP session IDs, with names such as `sample-redirect`;
- `cwd`, `dispatcherCwd` and `dispatcherProject`, with paths such as
  `/work/sample`;
- the adapter path in `launcher` and the process IDs in `adapterProcess`;
- dispatcher and caller IDs, and any host or user name.

Use the same replacement in every file of one fixture, so the IDs still match.
Keep the prompts and answers of the scenario free of real content. Search the
result for your user name and home directory before you commit. Git ignores
files named `*.local.ndjson`, so use that ending for raw recordings.

Never record a fixture from your normal Taube home or from a real agent.

## Conventions

Biome and TypeScript check formatting, lint rules and types through
`bun run check`. These rules go beyond them or explain them.

- Keep every function at a cognitive complexity of 15 or less. Split the
  function; do not suppress the rule. See the
  [contribution guide](../../CONTRIBUTING.md#develop-and-check-your-change).
- A `biome-ignore` comment names its rule and gives a reason.
- Follow the [code structure rules](code-structure.md): folders and their
  imports, module and function size, state apart from rendering, reuse
  through `src/shared/`, and comments on what the code cannot say. The package publishes `dist/cli.js`.
- Import local modules in `src/` with the `.ts` ending.
- Use TypeScript syntax that can be stripped without generating JavaScript.
  The TypeScript check enforces `erasableSyntaxOnly`.
- Keep `@losoft/taube` as the sole runtime dependency. Bundle presentation
  libraries from devDependencies. Keep Bun APIs in tooling and tests.
- Use named exports. Build stateful parts as `create…` functions that return
  an object. Classes are used for error types only.
- Resolve Taube with `resolveTaube(taubeCliEnv())`. Pass the target and the same
  environment to `spawnResolvedTaube` or `spawnResolvedTaubeSync`.
- Clean text from Taube records before it reaches the screen
  (`clean` in `src/terminal-chrome.ts`).
- Do not print a caught parser or I/O error. Its message can contain a path
  or session content. `src/cli.ts` prints fixed messages instead.
- Put monitor tests in `test/`. `bun test` does not run tests in other
  folders, and `test/test-roots.test.ts` fails on a test file outside `test/`
  unless its allowlist names the file with a reason. The plugin hook tests sit
  beside the hooks and are on that allowlist, because the CI step
  `claude plugin test` runs them.
- Do not change versions or `CHANGELOG.md`. CI rejects such a pull request.
  See the [release guide](releasing.md#release-pull-request).

## Claude Code plugin checks

Run these checks with a Claude Code installation that supports function-hook
modules. See [plugin requirements](../claude-code-plugin.md) for details.
CI runs them with a pinned `@anthropic-ai/claude-code` through `npx`; they need
no credentials. Keep the manual commands for local runs.

```sh
claude plugin validate .claude-plugin/marketplace.json
claude plugin validate plugins/taube-monitor
claude plugin test plugins/taube-monitor
```
