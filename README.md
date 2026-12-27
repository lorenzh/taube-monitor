<p align="center">
  <img src="https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/logo.svg" alt="Taube dove logo" width="128">
</p>

# Taube Monitor

[![npm](https://img.shields.io/npm/v/@losoft/taube-monitor)](https://www.npmjs.com/package/@losoft/taube-monitor)
[![CI](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/lorenzh/taube-monitor)](LICENSE)

**See what your coding agents are doing, live in your terminal.**

With [Taube](https://github.com/lorenzh/taube), your coding agent hands tasks to other agents: Codex asks Claude Code for a review, Claude Code lets Grok write tests. Taube Monitor shows these jobs while they run. You see who works on what, read each conversation, compare the answers and step in when you need to.

![Taube Monitor tour: session list, group comparison, session details and search](docs/monitor-demo.gif)

**Website:** [taube.losoft.dev](https://taube.losoft.dev) has the manual, use cases and best practices.

**Jump to:** [Quick start](#quick-start) · [Tour](#tour) · [Keys](#keys-and-settings) · [All features](#all-features) · [Documentation](#documentation)

<a name="try-it"></a>

## Quick start

### 1. Try the demo

Install [Node.js](https://nodejs.org/) 22.13 or newer. It comes with npm and npx. Then run the demo. It plays sample sessions, so you don't need Taube yet.

```sh
npx @losoft/taube-monitor --demo
```

The demo starts on a sample group: one task that went to four agents. Press Enter to open the group and Enter again to open the selected agent. Esc goes back one step and `q` quits. In the list, press `w` to see the [sample workflows](docs/terminal-monitor.md#workflow-runs-in-the-list).

### 2. Watch your own agents

Install [Taube in your agent](https://github.com/lorenzh/taube#install-in-your-agent) (Codex, Claude Code or Grok Build) and let it hand a task to another agent. Then open the monitor in a second terminal.

```sh
npx @losoft/taube-monitor
```

An empty list means that no Taube session matches yet. By default you see the sessions of all dispatchers. A dispatcher is the identity that owns a run. Use `--mine` to see only the sessions of the calling dispatcher, or `--dispatcher ID` for one dispatcher.

To run `taube-monitor` directly, install it globally.

```sh
npm install --global @losoft/taube-monitor
```

The monitor uses the `taube` on your PATH. If there is none, it uses the copy that is installed with it. If the monitor says that a journal requires Taube 0.5.0 or later, upgrade the `taube` on your PATH.

### 3. Watch other machines too

If Taube is connected to remote hosts, their sessions show up in the same list. The automatic layout then has a **Host** column. Press **Alt+h** to filter by host and **Alt+o** for the host overview. It shows for each host:

- whether it is reachable, whether its Taube is compatible and whether its watch is up to date
- description and labels
- used and free slots, load per core and free memory in bytes

`unbounded` means that the host has no slot limit. `unknown` means that it reported no value.

The monitor looks for connected hosts every 15 seconds with `taube hosts --connected --json`. Taube has to report `capabilities.generationBoundSessions: true` there. If it doesn't, the monitor says so and shows only local sessions. If one check fails for a moment, the running watches carry on.

When a host drops out, its rows stay visible. You can't reply to, interrupt or stop its sessions until the monitor has fresh data. The other hosts keep updating. Every action goes to the host and dispatcher of the selected session. See [Sessions across hosts](docs/reading-sessions.md#sessions-across-hosts).

## Tour

All screenshots show the sample sessions of `--demo`.

### Session list: who works on what

![Session list with a running group of four agents, two single sessions and finished sessions](docs/overview.png)

- Running, queued (`WAIT`) and finished sessions with harness, status, duration and target directory.
- A group dispatch (one task for several agents) is one row with its members below. Press ← to fold it and → to unfold it.
- `⑂` marks a session that runs in a Git worktree.
- Press `/` to search. Press `f`, `h` or `d` to filter by status, agent or dispatcher.

### Group details: compare the answers

![Group details comparing the latest answers of codex, claude and grok side by side](docs/compare.png)

- Read the latest answers of all agents that got the same brief, side by side.
- Press `t` to switch between **Overview** (activity, usage and changes of each member) and **Compare**.
- Press Enter to open one member. Press F3 to stop the group.

### Session details: read the conversation

![Session details with context usage, caller, worktree, the prompt, an expanded tool group and the answer](docs/details.png)

- The header shows model, effort, context usage, caller, directories and worktree changes.
- The timeline shows your prompts, tool calls with status and duration, permission decisions and answers. A running answer follows live.
- Press `r` to reply, `i` to interrupt a running turn and send a new instruction, `m` to switch between formatted and plain text.

<a name="navigate"></a>
<a name="settings"></a>

## Keys and settings

The footer always shows the keys of the current view, and `?` lists all of them.

| Key | Action |
| --- | --- |
| ↑ / ↓ | Select a list row, workflow step or expandable timeline item |
| PgUp / PgDn | Page through the list or the timeline |
| Enter / Space | Open a workflow, group or session, or toggle a long message or tool group |
| ⇧← / ⇧→ | Step to the previous or next session, group member or agent step while session details stay open |
| Home / End | Select the first or last row of the list, or jump to the top or bottom of the current view |
| ⇧↓ | Like End, jump to the latest event in a transcript or workflow journal and follow it |
| Tab / Shift+Tab | Jump to your next or previous message |
| Esc | Go back one step |
| / | Search sessions, groups, workflows and steps |
| ? | Show the active shortcuts |
| F2 | Change settings |
| q | Quit from the list or details |
| Ctrl+C | Quit from anywhere, also from help, dialogs and text input |

The mouse works too:

- Click a session to open it. Click a group or workflow to fold or unfold it.
- Click a long message, a tool group or the **latest** hint in the timeline.
- Click `← back`, **F2 settings** or **F3 Stop** in the footer of the list and session details.
- Scroll with the wheel.

Workflow details and the host overview work with the keyboard only. In group details the wheel works, but clicks do nothing.

Press F2 to change the keyboard preset (default, vim or emacs), mouse control, theme, date/time format, columns or shortcuts, and Ctrl+S to save. While **Add key** or **Replace all keys** waits for a key, Ctrl+S becomes the new key instead. To use another preset for one run, start the monitor with `--preset NAME`.

The monitor saves your settings in Taube home. That's `~/.taube`, or the directory in `LOSOFT_TAUBE_HOME`. See the [full keyboard reference](docs/keyboard-shortcuts.md) and [Settings](docs/settings.md).

## All features

**Find sessions**

- See running, queued and finished sessions. A queued row shows `WAIT`, how long it has been waiting and its queue position if Taube reports one. A running session shows `quiet` after five minutes without reported activity, unless it waits for permission. [Session list](docs/reading-sessions.md#session-list)
- Search the list, or filter it by status, agent, dispatcher or caller. [Session list](docs/reading-sessions.md#session-list)
- Choose your columns in F2 → Columns, for example **Model**, **Effort** or **Context** (the percentage of the context window in use). [List columns](docs/settings.md#settings-file)
- Browse local and remote sessions in one list. [Sessions across hosts](docs/reading-sessions.md#sessions-across-hosts)
- See which sessions run in a Git worktree. `⑂` and the worktree name mark the target directory, and the `worktree` step of the status filter (`f`) lists them. Search finds the worktree name and branch. [Worktrees](docs/reading-sessions.md#session-details)

**Compare agents and follow workflows**

- See a group dispatch as one row with its members and their combined progress. [Groups](docs/reading-sessions.md#groups)
- Open a group to see the activity, usage and cost of its members. Press `t` for **Compare**, the latest answers of the started members. A wide terminal shows them side by side, a narrow one shows one answer with tabs. ⇧← and ⇧→ step through the members in session details, and `g` (`o` in the vim preset) opens the group again. [Group details](docs/reading-sessions.md#group-details)
- Browse local workflow runs and their steps. `w` changes what the list shows and Alt+w filters by workflow name. [Workflow list](docs/terminal-monitor.md#workflow-runs-in-the-list)
- Open a workflow as tree, graph or journal. Press `t` to switch, `v` to preview a value and F3 to stop the run. Open an agent step to read its conversation. [Workflow details](docs/terminal-monitor.md#workflow-details)
- Replay the [journal](docs/terminal-monitor.md#workflow-journal) of a saved run. If the watch of a live workflow drops, the monitor [reconnects by itself](docs/troubleshooting.md#workflows).

**Read a session**

- Open a session at its latest event. A running answer follows live. Scroll up to keep your place, and press End or ⇧↓ to follow again. [Navigation](docs/reading-sessions.md#navigate-the-timeline)
- Follow messages, model and effort changes, tool calls, permission decisions, deliveries and answers in one timeline. A follow-up run of the same conversation continues it. [Transcript](docs/reading-sessions.md#read-a-transcript)
- Press Home to see the caller, directories, model, effort, session mode and context usage. When the header scrolls away, a footer keeps the most important facts in view. [Session details](docs/reading-sessions.md#session-details)
- Check the changes, branch and state of a worktree. `y` copies its path if your terminal supports OSC 52. [Worktrees](docs/reading-sessions.md#session-details)
- See the cost if the adapter reports one, and how long a run waited for a slot. A run that stopped before it got a slot has no start time and no duration. [Session details](docs/reading-sessions.md#session-details)
- Check where the repository came from and whether its result was delivered. [Repository delivery](docs/reading-sessions.md#repository-delivery)
- Press `m` to switch between formatted and plain text. [Navigation](docs/reading-sessions.md#navigate-the-timeline)

**Step in**

- Reply to a session. A running run gets your message as a follow-up. A finished one is resumed or continued in a new run. [Reply](docs/acting-on-sessions.md#reply-to-a-session)
- Redirect a running turn with **Interrupt and send** (`i`, Taube 0.7.0 or later). In a plain terminal, set `TAUBE_DISPATCHER` to enable it. The list counts the interrupted turns of a run, and the timeline shows who interrupted each one and what happened next. [Interrupt](docs/acting-on-sessions.md#interrupt-and-send)
- See pending permission requests in the list and the timeline. The monitor can't answer them. [Permissions](docs/acting-on-sessions.md#permission-requests)
- Stop the selected run, or a whole group from its group details. [Stop a run](docs/acting-on-sessions.md#stop-a-run)

**Export**

- Turn saved Taube events into a Markdown or JSON summary. [Reports](docs/reports.md)

If you redirect stdin or stdout and pass no arguments, `taube-monitor` runs in [report mode](docs/reports.md).

## Documentation

Read the manual online at [taube.losoft.dev/monitor](https://taube.losoft.dev/monitor/), together with use cases and best practices for Taube and Taube Monitor.

| Guide | What it covers |
| --- | --- |
| [Terminal monitor](docs/terminal-monitor.md) | Global install, demo, which sessions to show and local workflows |
| [Workflows](docs/terminal-monitor.md#workflow-runs-in-the-list) | Find runs, inspect the [tree, graph and journal](docs/terminal-monitor.md#workflow-details) and open [agent sessions](docs/terminal-monitor.md#sessions-in-workflows) |
| [Read sessions](docs/reading-sessions.md) | Session list, remote hosts, groups, worktrees, repository delivery, costs and transcripts |
| [Act on sessions](docs/acting-on-sessions.md) | Reply, interrupt and send, permission requests and stop |
| [Keyboard shortcuts](docs/keyboard-shortcuts.md) | Keys of the default preset |
| [Settings](docs/settings.md) | Taube home (`LOSOFT_TAUBE_HOME`), keyboard presets, mouse, date/time format, columns and themes |
| <a name="themes"></a>[Themes](docs/settings.md#themes) | Choose a palette or add your own |
| <a name="export-a-report"></a>[Export a report](docs/reports.md) | Record watch events and make a summary |
| [Troubleshooting](docs/troubleshooting.md) | Messages with cause and remedy, and the Taube version each feature needs |

For contributors: [Development](docs/development/README.md) (run the demos and tests), [Architecture](docs/development/architecture.md) (modules and data flow) and [Releasing](docs/development/releasing.md) (release PRs and publishing).

## Project status

Taube Monitor is pre-1.0. See the [changelog](CHANGELOG.md) for released changes
and [GitHub milestones](https://github.com/lorenzh/taube-monitor/milestones) for planned work.
The monitor reads its sessions from [Taube](https://github.com/lorenzh/taube) and grew
out of the [Flugbuch demo](https://github.com/lorenzh/taube-test).

<a name="development"></a>

## Contributing

Ask questions, report bugs or suggest changes in [GitHub Issues](https://github.com/lorenzh/taube-monitor/issues).
Small pull requests are welcome. Read the [contribution guide](CONTRIBUTING.md)
and follow the [Code of Conduct](CODE_OF_CONDUCT.md).

Report vulnerabilities through the [security policy](SECURITY.md).

## License

[MIT](LICENSE)
