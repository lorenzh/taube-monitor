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

**Website:** [taube.losoft.dev](https://taube.losoft.dev) has the manual, use cases and best practices.

**Jump to:** [Quick start](#quick-start) · [Tour](#tour) · [Keys](#keys-and-settings) · [All features](#all-features) · [Documentation](#documentation)

<a name="try-it"></a>

## Quick start

### 1. Try the demo

Install [Node.js](https://nodejs.org/) 22.13 or newer, which includes npm and npx. Then run the demo. It shows sample sessions and needs no Taube setup.

```sh
npx @losoft/taube-monitor --demo
```

The demo starts on a sample group. Press Enter to open it, Enter again to open the selected member, Esc to go back one step, or `q` to quit. From the list, press `w` to try the [sample workflows](docs/terminal-monitor.md#workflow-runs-in-the-list).

### 2. Watch your own agents

Install [Taube in your agent](https://github.com/lorenzh/taube#install-in-your-agent) (Codex, Claude Code or Grok Build) and let it hand a task to another agent. Then open the monitor in a second terminal.

```sh
npx @losoft/taube-monitor
```

The monitor starts the local watch immediately and adds a watch for each eligible connected Taube host. Use `--mine` to show only sessions from the calling dispatcher (the identity that owns the runs), or `--dispatcher ID` for one dispatcher. An empty list means that no Taube session matches the scope yet.

With remote watches, the automatic layout shows a **Host** column. Press **Alt+h** to cycle the host filter and **Alt+o** for the host overview. The overview shows reachability, protocol compatibility, watch freshness, description, labels, used and free slots, load per core and free memory in bytes. An unlimited slot pool shows **unbounded**. Missing telemetry shows **unknown**.

The monitor refreshes `taube hosts --connected --json` every 15 seconds. Remote watches require `capabilities.generationBoundSessions: true`. Without it the monitor explains the limitation and shows local sessions. A temporary discovery failure leaves healthy watches running. When a watch disconnects, its rows remain visible and mutations wait for a fresh snapshot. Other hosts continue updating. Details, replies, interrupts and stops use the selected session’s host and dispatcher scope.

To run `taube-monitor` directly, install it globally.

```sh
npm install --global @losoft/taube-monitor
```

If `taube` is on your PATH, the monitor uses it. Otherwise it uses the installed Taube dependency. If the monitor says a journal requires Taube 0.5.0 or later, upgrade the copy on your PATH.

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

Mouse control is on by default. Click a session to open it, click a group to fold or unfold it, click a timeline item, the **latest** hint or a footer shortcut, and scroll with the wheel.

Use F2 to change the keyboard preset (default, vim or emacs), mouse control, theme, date/time format, columns or shortcuts. Press Ctrl+S to save. While **Add key** or **Replace keys** waits for a key, Ctrl+S becomes the new key instead. Pass `--preset NAME` to use another preset for one run. The monitor saves settings in Taube home, `~/.taube` or the directory in `LOSOFT_TAUBE_HOME`. See the [full keyboard reference](docs/keyboard-shortcuts.md).

## All features

- Find running, queued and finished sessions. Queued rows show `WAIT`, their queue position when Taube reports it, and how long they have been waiting. Running sessions show `quiet` five minutes after the last reported activity unless they are waiting for permission. [Session list](docs/reading-sessions.md#session-list)
- Search the list or filter by status, agent, dispatcher or caller. Use F2 → Columns to show **Model**, **Effort** and **Context** (the percentage of the context window in use). [List columns](docs/settings.md#settings-file)
- Browse local and remote sessions in one list. Groups stay separate by host and dispatcher. A linked timeline follows the resume chain on one host. [Read sessions across hosts](docs/reading-sessions.md#sessions-across-hosts)
- See when a run stopped before it got a slot. Its details show the queue wait and finish time, with the run start and duration left blank. [Session timing](docs/reading-sessions.md#session-details)
- See which sessions run in a git worktree: `⑂` and the worktree name mark the target directory. The `worktree` step of the status filter (`f`) lists them, and search (`/`) matches the worktree name and branch. Details show the path, branch, changes and worktree state, and `y` copies the path through OSC 52 if your terminal supports it. [Worktrees](docs/reading-sessions.md#session-details)
- Check the repository source and delivery status in session details. See the result ref, pinned commit, partial results and delivery errors when Taube reports them. [Repository delivery](docs/reading-sessions.md#repository-delivery)
- Browse local workflow runs and their steps. With workflows in the list, `w` cycles through all rows, workflows, sessions outside workflows, groups and single sessions. Alt+w filters by workflow name. [Workflow list](docs/terminal-monitor.md#workflow-runs-in-the-list)
- Press Enter on a workflow to inspect it. Use `t` to cycle through Tree, Graph and Journal, `v` to preview a value and F3 to request a stop. Open an agent step to read its conversation. [Workflow details](docs/terminal-monitor.md#workflow-details)
- Open a saved run to replay its [journal](docs/terminal-monitor.md#workflow-journal). If a live workflow watch disconnects, the monitor [reconnects automatically](docs/troubleshooting.md#workflows). Once details show a finished run, a delayed list update cannot mark that execution as running again.
- See a group dispatch as one row with its members indented below and their combined progress. Fold or unfold it with ← and →. Search also matches the group name and member labels. [Groups](docs/reading-sessions.md#groups)
- Open a group to compare its members. **Overview** shows each member's activity and usage; press `t` for **Compare**, the latest answers of the started members. A wide terminal shows them side by side; a narrow one shows one answer with tabs. Enter opens a member, whose details show its group position and the shared brief. ⇧← and ⇧→ step through the members in dispatch order without wrapping, also to members that a filter hides, and `g` (`o` in the vim preset) opens the group again. F3 in group details stops the group's running and queued members after you confirm. [Group details](docs/reading-sessions.md#group-details)
- Open a session at its latest event. A running answer follows live; scroll up to keep your place, and press End or ⇧↓ to return. Press Home to see the caller, directories, the reported and confirmed model, effort, session mode and context usage. When the header scrolls away, a footer keeps harness, model, effort, status and context in view. Narrow terminals drop token counts, the gauge and then the status, and the reply input takes the footer's place while it is open. [Session details](docs/reading-sessions.md#session-details), [navigation](docs/reading-sessions.md#navigate-the-timeline)
- See adapter-reported costs in session details. Group **Overview** totals costs by unit and marks the totals as partial if any member lacks a report. [Group details](docs/reading-sessions.md#group-details)
- Follow your messages, model and effort changes, tool calls with their status and duration, permission decisions, deliveries and answers in one timeline. Linked runs share that timeline and keep your place when a follow-up starts. The monitor skips unfamiliar lifecycle events while supported turn updates continue. [Transcript](docs/reading-sessions.md#read-a-transcript)
- Press `m` to switch between formatted and plain text. Word wrapping drops spaces at the break and preserves explicit indentation. [Timeline navigation](docs/reading-sessions.md#navigate-the-timeline)
- Reply to a session from its details: queue a follow-up for a running run, or resume or continue a finished one. [Reply](docs/acting-on-sessions.md#reply-to-a-session)
- Redirect a running turn with **Interrupt and send** (`i`, Taube 0.7.0 or later). The list shows how many turns of a run were interrupted. The timeline shows for each turn who interrupted it, when, and whether the run was redirected or force-stopped, with a link to the replacement turn when there is one. In a plain terminal, set `TAUBE_DISPATCHER` to enable the action. [Interrupt](docs/acting-on-sessions.md#interrupt-and-send)
- See pending permission requests in the list and the timeline. The monitor shows them read-only. [Permissions](docs/acting-on-sessions.md#permission-requests)
- Ask Taube to stop the selected live run, or a whole group from its group details. [Stop a run](docs/acting-on-sessions.md#stop-a-run)
- Turn saved Taube events into a Markdown or JSON summary. [Reports](docs/reports.md)

Redirecting stdin or stdout with no arguments selects [report mode](docs/reports.md).

## Documentation

Read the manual online at [taube.losoft.dev/monitor](https://taube.losoft.dev/monitor/), together with use cases and best practices for Taube and Taube Monitor.

| Guide | What it covers |
| --- | --- |
| [Terminal monitor](docs/terminal-monitor.md) | Global install, demo, dispatcher selection and local workflows |
| [Workflows](docs/terminal-monitor.md#workflow-runs-in-the-list) | Find runs, inspect the [tree, graph and journal](docs/terminal-monitor.md#workflow-details) and open [agent sessions](docs/terminal-monitor.md#sessions-in-workflows) |
| [Read sessions](docs/reading-sessions.md) | Session list, remote hosts, groups, worktrees, repository delivery, costs and transcripts |
| [Act on sessions](docs/acting-on-sessions.md) | Reply, interrupt and send, permission requests and stop |
| [Keyboard shortcuts](docs/keyboard-shortcuts.md) | Keys of the default preset |
| [Settings](docs/settings.md) | Taube home (`LOSOFT_TAUBE_HOME`), keyboard presets, mouse, date/time format and columns |
| <a name="themes"></a>[Themes](docs/settings.md#themes) | Choose a palette or add your own |
| <a name="export-a-report"></a>[Export a report](docs/reports.md) | Record watch events and make a summary |
| [Troubleshooting](docs/troubleshooting.md) | Messages with cause and remedy, and the Taube version each feature needs |

For contributors: [Development](docs/development/README.md) (run the demos and tests), [Architecture](docs/development/architecture.md) (modules and data flow) and [Releasing](docs/development/releasing.md) (release PRs and publishing).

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

Report vulnerabilities through the [security policy](SECURITY.md).

## License

[MIT](LICENSE)
