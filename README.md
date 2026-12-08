<p align="center">
  <img src="https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/logo.svg" alt="Taube dove logo" width="128">
</p>

# Taube Monitor

[![npm](https://img.shields.io/npm/v/@losoft/taube-monitor)](https://www.npmjs.com/package/@losoft/taube-monitor)
[![CI](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/lorenzh/taube-monitor)](LICENSE)

**See what your coding agents are doing, live in your terminal.**

With [Taube](https://github.com/lorenzh/taube), your coding agent hands tasks to other agents: Codex asks Claude Code for a review, Claude Code lets Grok write tests. Taube Monitor shows these jobs while they run. See who works on what, read each conversation, compare answers and step in when you need to.

![Taube Monitor tour: session list, group comparison, session details and search](docs/monitor-demo.gif)

**Jump to:** [Quick start](#quick-start) · [Tour](#tour) · [In Claude Code](#in-claude-code) · [Keys](#keys-and-settings) · [All features](#all-features) · [Documentation](#documentation)

<a name="try-it"></a>

## Quick start

### 1. Try the demo

Install [Bun](https://bun.sh/) 1.4.2 or newer with `bun` on your PATH. Then run the demo. It shows sample sessions and needs no Taube setup.

```sh
npx @losoft/taube-monitor --demo
```

The demo starts on a sample group. Press Enter to open it, Enter again to open the selected member, Esc to go back one step, or `q` to quit.

### 2. Watch your own agents

Install [Taube in your agent](https://github.com/lorenzh/taube#install-in-your-agent) (Codex, Claude Code or Grok Build) and let it hand a task to another agent. Then open the monitor in a second terminal.

```sh
npx @losoft/taube-monitor
```

The monitor shows all local Taube sessions. Use `--mine` to show only sessions from the calling dispatcher (the identity that owns the runs), or `--dispatcher ID` for one dispatcher. An empty list means that no Taube session matches the scope yet.

To run `taube-monitor` directly, install it globally.

```sh
npm install --global @losoft/taube-monitor
```

If `taube` is on your PATH, the monitor uses it. Otherwise it uses the included Taube CLI, which needs Node.js 22.13 or newer. If the monitor says a journal requires Taube 0.5.0 or later, upgrade the copy on your PATH.

## Tour

All screenshots show the sample sessions of `--demo`.

### Session list: who works on what

![Session list with a running group of four agents, two single sessions and finished sessions](docs/overview.png)

- Running, queued (`WAIT`) and finished sessions with harness, status, duration and target directory.
- A group dispatch is one row with its members below. Fold it with ← and →.
- `⑂` marks a session that runs in a Git worktree.
- Press `/` to search, `f`, `h` and `d` to filter by status, agent or dispatcher.

### Group details: compare the answers

![Group details comparing the latest answers of codex, claude and grok side by side](docs/compare.png)

- Send one brief to several agents and read their latest answers side by side.
- Press `t` to switch between **Overview** (activity, usage and changes of each member) and **Compare**.
- Press Enter to open one member, F3 to stop the group.

### Session details: read the conversation

![Session details with context usage, caller, worktree, the prompt, an expanded tool group and the answer](docs/details.png)

- The header shows model, effort, context usage, caller, directories and worktree changes.
- The timeline shows your prompts, tool calls with status and duration, permission decisions and answers. A running answer follows live.
- Press `r` to reply, `i` to interrupt a running turn and send a new instruction, `m` to switch between formatted and plain text.

## In Claude Code

The Claude Code plugin shows a session count in the prompt hint. Type `/taube-sessions` to open a pane with the sessions of the current conversation and preview their newest turns.

```sh
claude plugin marketplace add lorenzh/taube-monitor
claude plugin install taube-monitor@taube-monitor
```

Restart the Code session after installation. See the [Claude Code plugin guide](docs/claude-code-plugin.md) for requirements and details.

<a name="navigate"></a>
<a name="settings"></a>

## Keys and settings

The footer always shows the keys of the current view, and `?` lists all of them.

| Key | Action |
| --- | --- |
| ↑ / ↓ | Select a session or expandable timeline item |
| PgUp / PgDn | Page through the list or the timeline |
| Enter / Space | Open a group or session, or toggle a long message or tool group |
| ⇧← / ⇧→ | Step to the previous or next session or group member while details stay open |
| Home / End | Select the first or last row of the list, which can be a group, or jump to the top or the latest event in details |
| ⇧↓ | Like End: in details, jump to the latest event and follow it |
| Tab / Shift+Tab | Jump to your next or previous message |
| Esc | Go back one step |
| / | Search sessions |
| ? | Show the active shortcuts |
| F2 | Change settings |
| q | Quit from the list or details |
| Ctrl+C | Quit from anywhere, also from help, dialogs and text input |

Mouse control is on by default. Click a session to open it, click a group to fold or unfold it, click a timeline item, the **latest** hint or a footer shortcut, and scroll with the wheel.

Use F2 to change the keyboard preset (default, vim or emacs), mouse control, theme, date/time format, columns or shortcuts. Press Ctrl+S to save. While **Add key** or **Replace keys** waits for a key, Ctrl+S becomes the new key instead. Pass `--preset NAME` to use another preset for one run. The monitor saves settings in Taube home, `~/.taube` or the directory in `LOSOFT_TAUBE_HOME`. See the [full keyboard reference](docs/terminal-monitor.md#keyboard-shortcuts).

## All features

- Find running, queued and finished sessions. Queued rows show `WAIT`, their queue position when Taube reports it, and how long they have been waiting. Search the list or filter by status, agent, dispatcher or caller. Model and effort can appear as list columns (F2 → Columns). [Session list](docs/terminal-monitor.md#session-list)
- See which sessions run in a git worktree: `⑂` and the worktree name mark the target directory. The `worktree` step of the status filter (`f`) lists them, and search (`/`) matches the worktree name and branch. Details show the path, branch, changes and worktree state, and `y` copies the path through OSC 52 if your terminal supports it. [Worktrees](docs/terminal-monitor.md#session-details)
- See a group dispatch as one row with its members indented below and their combined progress. Fold or unfold it with ← and →, and press `w` to show all rows, only groups or only single sessions. Search also matches the group name and member labels. [Groups](docs/terminal-monitor.md#groups)
- Open a group to compare its members. **Overview** shows each member's activity and usage; press `t` for **Compare**, the latest answers of the started members. A wide terminal shows them side by side; a narrow one shows one answer with tabs. Enter opens a member, whose details show its group position and the shared brief. ⇧← and ⇧→ step through the members in dispatch order without wrapping, also to members that a filter hides, and `g` (`o` in the vim preset) opens the group again. F3 in group details stops the group's running and queued members after you confirm. [Group details](docs/terminal-monitor.md#group-details)
- Open a session at its latest event. A running answer follows live; scroll up to keep your place, and press End or ⇧↓ to return. Press Home to see the caller, directories, the reported and confirmed model, effort, session mode and context usage. When the header scrolls away, a footer keeps harness, model, effort, status and context in view. Narrow terminals drop token counts, the gauge and then the status, and the reply input takes the footer's place while it is open. [Session details](docs/terminal-monitor.md#session-details), [navigation](docs/terminal-monitor.md#navigate-the-timeline)
- Follow your messages, model and effort changes, tool calls with their status and duration, permission decisions, deliveries and answers in one timeline. Press `m` to switch between formatted and plain text. Linked runs share one conversation. [Transcript](docs/terminal-monitor.md#read-a-transcript)
- Reply to a session from its details: queue a follow-up for a running run, or resume or continue a finished one. [Reply](docs/terminal-monitor.md#reply-to-a-session)
- Redirect a running turn with **Interrupt and send** (`i`, Taube 0.7.0 or later). The list shows how many turns of a run were interrupted. The timeline shows for each turn who interrupted it, when, and whether the run was redirected or force-stopped, with a link to the replacement turn when there is one. In a plain terminal, set `TAUBE_DISPATCHER` to enable the action. [Interrupt](docs/terminal-monitor.md#interrupt-and-send)
- See pending permission requests in the list and the timeline. The monitor shows them read-only. [Permissions](docs/terminal-monitor.md#permission-requests)
- Ask Taube to stop the selected live run, or a whole group from its group details. [Stop a run](docs/terminal-monitor.md#stop-a-run)
- Turn saved Taube events into a Markdown or JSON summary. [Reports](docs/terminal-monitor.md#export-a-report)
- See a session count in the Claude Code prompt hint. Type `/taube-sessions` to open a pane with the sessions of the current conversation, in the terminal or the local Desktop Code tab, and preview their five newest turns with **Show turns**. [Claude Code plugin](docs/claude-code-plugin.md)

Redirecting stdin or stdout with no arguments selects [report mode](docs/terminal-monitor.md#export-a-report).

## Documentation

| Guide | What it covers |
| --- | --- |
| [Terminal monitor](docs/terminal-monitor.md) | Global install, dispatcher selection, details and transcripts |
| [Settings](docs/terminal-monitor.md#settings) | Taube home (`LOSOFT_TAUBE_HOME`), keyboard presets, mouse, date/time format and columns |
| <a name="themes"></a>[Themes](docs/terminal-monitor.md#themes) | Choose a palette or add your own |
| <a name="export-a-report"></a>[Export a report](docs/terminal-monitor.md#export-a-report) | Record watch events and make a summary |
| <a name="claude-code-plugin"></a>[Claude Code plugin](docs/claude-code-plugin.md) | Install the plugin, open `/taube-sessions` and preview turns |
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
