<p align="center">
  <img src="https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/logo.svg" alt="Taube dove logo" width="128">
</p>

# Taube Monitor

[![npm](https://img.shields.io/npm/v/@losoft/taube-monitor)](https://www.npmjs.com/package/@losoft/taube-monitor)
[![CI](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/lorenzh/taube-monitor)](LICENSE)

Taube Monitor shows local agent sessions in your terminal. It reads them from
[Taube](https://github.com/lorenzh/taube), a tool that lets coding agents hand tasks to each other.

See which tasks are still running and where each agent is working. Check the
dispatcher (the identity that owns the run) and the caller (the conversation
that requested it). Open a session to follow the conversation as new turns arrive.

![Taube Monitor showing sample agent sessions in the terminal](docs/monitor-demo.gif)

<a name="try-it"></a>

## Quick start

Install [Bun](https://bun.sh/) 1.4.2 or newer with `bun` on your PATH.
Run the published package with npm’s `npx` in a terminal. The `--demo` flag shows sample
sessions and needs no Taube setup.

```sh
npx @losoft/taube-monitor --demo
```

Press Enter to open a sample session, Esc to go back, or `q` to quit.

With no arguments, the monitor shows all local Taube sessions when both stdin and
stdout are terminals. Use `--mine` to show only sessions from the calling
dispatcher. Redirecting either stream with no arguments selects [report mode](docs/terminal-monitor.md#export-a-report).

If `taube` is on your PATH, the monitor uses it. Otherwise it uses the included
Taube CLI. The included CLI needs Node.js 22.13 or newer. If the monitor says
a journal requires Taube 0.5.0 or later, upgrade the copy on your PATH.

```sh
npx @losoft/taube-monitor
```

An empty live list means no local Taube sessions yet, and the demo shows sample data.

## What you can do

- Find running, queued and finished sessions. Queued rows show `WAIT` and how long they have been waiting. Search the list or filter by status, agent, dispatcher or caller. [Session list](docs/terminal-monitor.md#session-list)
- Open a session at its latest event. Press Home to see its caller, working directory and model. [Session details](docs/terminal-monitor.md#session-details)
- Follow your messages, tool calls, permission decisions and answers in one timeline. Linked runs share one conversation. [Transcript](docs/terminal-monitor.md#read-a-transcript)
- Reply to a session from its details: queue a follow-up for a running run, or resume or continue a finished one. [Reply](docs/terminal-monitor.md#reply-to-a-session)
- Redirect a running turn with **Interrupt and send** (`i`, Taube 0.7.0 or later), and see in the list and timeline which turns were interrupted, by whom and what replaced them. In a plain terminal, set `TAUBE_DISPATCHER` to enable the action. [Interrupt](docs/terminal-monitor.md#interrupt-and-send)
- See pending permission requests in the list and the timeline. The monitor shows them read-only. [Permissions](docs/terminal-monitor.md#permission-requests)
- Ask Taube to stop the selected live run. [Stop a run](docs/terminal-monitor.md#stop-a-run)
- Turn saved Taube events into a Markdown or JSON summary. [Reports](docs/terminal-monitor.md#export-a-report)
- See a session count in Claude Code and inspect sessions for the current conversation. [Claude Code plugin](docs/claude-code-plugin.md)

<a name="navigate"></a>
<a name="settings"></a>

## Keys and settings

| Key | Action |
| --- | --- |
| ↑ / ↓ | Select a session or expandable timeline item |
| Enter / Space | Open a session or toggle a long message or tool group |
| Tab / Shift+Tab | Jump to your next or previous message |
| Esc | Go back |
| / | Search sessions |
| ? | Show the active shortcuts |
| F2 | Change settings |
| q | Quit the monitor |

![Session timeline with an expanded tool group](docs/details.png)

Use F2 to change the theme, columns or shortcuts. Press Ctrl+S to save.
See the [full keyboard reference](docs/terminal-monitor.md#keyboard-shortcuts).

## Documentation

| Guide | What it covers |
| --- | --- |
| [Terminal monitor](docs/terminal-monitor.md) | Global install, dispatcher selection, details and transcripts |
| [Settings](docs/terminal-monitor.md#settings) | Taube home, keyboard presets and columns |
| <a name="themes"></a>[Themes](docs/terminal-monitor.md#themes) | Choose a palette or add your own |
| <a name="export-a-report"></a>[Export a report](docs/terminal-monitor.md#export-a-report) | Record watch events and make a summary |
| <a name="claude-code-plugin"></a>[Claude Code plugin](docs/claude-code-plugin.md) | Install the plugin and inspect the current conversation |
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
