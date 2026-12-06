<p align="center">
  <img src="docs/logo.svg" alt="Taube dove logo" width="128">
</p>

# Taube Monitor

[![npm](https://img.shields.io/npm/v/@losoft/taube-monitor)](https://www.npmjs.com/package/@losoft/taube-monitor)
[![CI](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/lorenzh/taube-monitor)](LICENSE)

Taube Monitor shows local [Taube](https://github.com/lorenzh/taube) agent sessions in your terminal.

See which tasks are still running and where each agent is working. Open a
session to follow the conversation as new turns arrive.

![Taube Monitor showing sample agent sessions in the terminal](docs/monitor-demo.gif)

<a name="try-it"></a>

## Quick start

Use a terminal with [Bun](https://bun.sh/) 1.4.2 or newer on your PATH.
Use npm’s `npx` to run the published package. The `--demo` flag shows sample
sessions and needs no Taube setup.

```sh
npx @losoft/taube-monitor --demo
```

Press Enter to open a sample session, Esc to go back, or `q` to quit.

To watch your own Taube sessions, run the same package without flags. If
`taube` is on your PATH, the monitor uses it. Otherwise it uses the included
Taube CLI, which needs Node.js 22.13 or newer.

```sh
npx @losoft/taube-monitor
```

## What you can do

- Find running and finished sessions. Search the list or filter by status, agent, dispatcher or caller. [Session list](docs/terminal-monitor.md#session-list)
- Check the session’s caller, working directory and model. [Session details](docs/terminal-monitor.md#session-details)
- Read prompts and answers as turns arrive. Linked runs share one conversation. [Transcript](docs/terminal-monitor.md#read-a-transcript)
- Ask Taube to stop the selected live run. [Stop a run](docs/terminal-monitor.md#stop-a-run)
- Turn saved Taube events into a Markdown or JSON summary. [Reports](docs/terminal-monitor.md#export-a-report)
- See a session count in Claude Code and inspect sessions for the current conversation. [Claude Code plugin](docs/claude-code-plugin.md)

<a name="navigate"></a>
<a name="settings"></a>

## Keys and settings

| Key | Action |
| --- | --- |
| ↑ / ↓ | Select a session or turn |
| Enter | Open a session or expand a turn |
| Esc | Go back |
| / | Search sessions |
| ? | Show the active shortcuts |
| F2 | Change settings |
| q | Quit the monitor |

Use F2 to change the theme, columns or shortcuts. Press Ctrl+S to save.
See the [full keyboard reference](docs/terminal-monitor.md#keyboard-shortcuts).

<a name="themes"></a>
<a name="export-a-report"></a>
<a name="claude-code-plugin"></a>

## Documentation

| Guide | What it covers |
| --- | --- |
| [Terminal monitor](docs/terminal-monitor.md) | Global install, dispatcher selection, details and transcripts |
| [Settings and themes](docs/terminal-monitor.md#settings) | Taube home, keyboard presets, columns and palettes |
| [Export a report](docs/terminal-monitor.md#export-a-report) | Record watch events and make a summary |
| [Claude Code plugin](docs/claude-code-plugin.md) | Install the plugin and inspect the current conversation |
| [Development](docs/development.md) | Run the demos, tests and plugin checks |
| [Releasing](docs/releasing.md) | Release PRs and publishing |

## Project status

Taube Monitor is pre-1.0. See the [changelog](CHANGELOG.md) for released changes
and [GitHub milestones](https://github.com/lorenzh/taube-monitor/milestones) for planned work.
The monitor reads sessions from [Taube](https://github.com/lorenzh/taube). It grew
out of the [Flugbuch demo](https://github.com/lorenzh/taube-test).

<a name="development"></a>

## Contributing

Ask questions, report bugs or suggest changes in [GitHub Issues](https://github.com/lorenzh/taube-monitor/issues).
Small pull requests are welcome. Read the [contribution guide](CONTRIBUTING.md)
and follow the [Code of Conduct](CODE_OF_CONDUCT.md).

For plugin changes, see the [plugin checks](docs/development.md#claude-code-plugin-checks).
Report vulnerabilities through the [security policy](SECURITY.md).

## License

[MIT](LICENSE)
