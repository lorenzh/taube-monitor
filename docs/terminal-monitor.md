---
title: Terminal monitor
description: Install the terminal monitor, try the demo, choose a scope and inspect local workflows.
tags: [terminal, sessions, install, workflows]
keywords: [install, demo, scope, dispatcher, first steps, guides, workflow runs, tree, graph, journal]
---

# Terminal monitor

## Install and choose a scope

The [quick start](../README.md#quick-start) uses the published npm package.
You can also install it globally to run `taube-monitor` directly.

```sh
npm install --global @losoft/taube-monitor
```

With no arguments, the monitor shows dispatchers across local and connected remote hosts when both stdin and
stdout are terminals. If either stream is redirected, it reads stdin and prints
a [report](reports.md) at end of input. The legacy `--monitor` flag also
starts the live monitor in a terminal. Use `--mine` for sessions
owned by the calling dispatcher. Use `--dispatcher review` for a dispatcher
named `review`.

```sh
taube-monitor
taube-monitor --mine
taube-monitor --dispatcher review
```

To try the current GitHub version, use `--yes` to skip npm’s install prompt.
The `--demo` flag plays sample Markdown and JSON conversations in your terminal.

```sh
npx --yes github:lorenzh/taube-monitor --demo
```

## Guides

| Guide | What it covers |
| --- | --- |
| [Workflows](#workflow-runs-in-the-list) | Find runs, inspect the [tree, graph and journal](#workflow-details) and open [agent sessions](#sessions-in-workflows) |
| [Read sessions](reading-sessions.md) | Session list, remote hosts, groups, worktrees, repository delivery, costs and transcripts |
| [Act on sessions](acting-on-sessions.md) | Reply, interrupt and send, permission requests and stop |
| [Keyboard shortcuts](keyboard-shortcuts.md) | Keys of the default preset |
| [Settings](settings.md) | Taube home, settings file, keyboard presets, columns and themes |
| [Export a report](reports.md) | Record watch events and make a summary |
| [Claude Code plugin](claude-code-plugin.md) | Count sessions and preview turns in the current conversation |
| [Troubleshooting](troubleshooting.md) | Messages, causes and remedies, and the Taube version each feature needs |

The short summaries below keep links to the older guides working.

## Session list

The overview separates active and finished sessions, with search and filters. See [Session list](reading-sessions.md#session-list).

### Groups

A group dispatch is one row with its members below it. See [Groups](reading-sessions.md#groups).

### Group details

**Overview** and **Compare** show the members of a group. See [Group details](reading-sessions.md#group-details).

### Member sessions

The details of a group member show its group and position. See [Member sessions](reading-sessions.md#member-sessions).

## Session details

Details show the session's directories, caller, worktree, model and effort. See [Session details](reading-sessions.md#session-details).

## Read a transcript

The timeline shows each message, tool group and answer in journal order. See [Read a transcript](reading-sessions.md#read-a-transcript).

### Navigate the timeline

Select, scroll and follow the latest event. See [Navigate the timeline](reading-sessions.md#navigate-the-timeline).

### Interrupted turns

The timeline marks turns that an interrupt cancelled. See [Interrupted turns](reading-sessions.md#interrupted-turns).

## Reply to a session

Press `r` in session details to reply. See [Reply to a session](acting-on-sessions.md#reply-to-a-session).

## Interrupt and send

Press `i` in the details of a running session to redirect it. See [Interrupt and send](acting-on-sessions.md#interrupt-and-send).

## Permission requests

The monitor shows permission requests read-only. See [Permission requests](acting-on-sessions.md#permission-requests).

## Stop a run

Press F3 to stop a running or queued session. See [Stop a run](acting-on-sessions.md#stop-a-run).

## Keyboard shortcuts

See the [keyboard shortcuts](keyboard-shortcuts.md) of the default preset.

## Settings

Press F2 to open settings. See [Settings](settings.md).

### Taube home

Set `LOSOFT_TAUBE_HOME` to choose the Taube home directory. See [Taube home](settings.md#taube-home).

### Settings file

The monitor saves settings to `monitor/config.json` inside Taube home. See [Settings file](settings.md#settings-file).

### Themes

Choose a palette or add your own. See [Themes](settings.md#themes).

## Export a report

Report mode turns saved Taube watch events into a Markdown or JSON summary. See [Export a report](reports.md).

## Workflow runs in the list

When Taube supports `taube workflow watch`, each local workflow run has a **⧉** row.
Its progress shows the current round or spread and dispatch budget when
available. Finished runs show the dispatch count or the limit they reached.
The header counts workflows and sessions separately. The Claude
Code plugin still counts sessions.

Running workflows start expanded. Finished workflows start folded. Press **←**
to fold or **→** to expand. Press **Enter** on a run to open its tree and
**Esc** to return. Press **Enter** on an indented step to inspect its session.
**F3** on a running workflow asks for confirmation before `taube workflow stop`.
On a step, F3 applies to that session.

Press **w** to cycle through all rows, workflows, sessions outside workflows,
groups and single sessions. **Alt+w** selects a workflow name. Use **/** to
search a name or step, **f** to filter by status and **c** to clear filters.

## Workflow details

Press **Enter** on a workflow to open the tree. The monitor reads the selected
run with `taube workflow watch --id RUN` in the current scope. **t** cycles
through Tree, Graph and Journal. **Esc** returns to the run in the list.

Once the details show that a run has finished, a delayed list update cannot
change its status back to running. A new execution can still start.

The tree follows the active step until you move the selection with **↑** or
**↓**. Use **Page Up**, **Page Down**, **Home** and **End** for long trees.
**←** folds a branch or selects the parent of a leaf. **→** unfolds a branch.
Completed rounds start folded. A failed run opens at the failed step when the
journal identifies it. The panel below the tree shows session identifiers or
failure details. The public watch stream describes inputs and spread items
without exposing prompt or reply text.

On a transform, loop or spread, **v** requests `taube workflow status RUN --values`.
This command returns values for the whole run. The monitor displays only a
preview of the selected value, limited to 400 terminal cells and the available
line width. It rejects responses larger than 4 MiB. Press **v** again to hide
the preview. **s** or **F3** asks for confirmation before stopping a live run.
Your fold choices survive changes to the filters. If workflow rows are missing,
check the [Taube CLI requirements](troubleshooting.md#workflows).

### Workflow graph

Use **↑** and **↓** to follow execution vertically. Use **←** and **→** to compare loop rounds or move across elements of a spread. When the spread is wider than the terminal, the window follows the selected element. The status strip summarizes the entire spread. Dashed boxes mark pending steps. Press **Enter** on a step with a session to inspect it.

### Workflow journal

Opening a saved run replays its recorded events. You can inspect a finished or interrupted run as long as its journal is available.

Press **t** in workflow details to reach Journal. The monitor follows incoming events. Scroll up to pause and use **End** to resume. **f** toggles between the selected step and all events. **Enter** on an event with a step returns to its exact path in the preceding view. Resizing keeps the selection.

The journal shows public event metadata. A retry says that the previous prompt was undelivered only when the earlier attempt at that step explicitly recorded it. Below 100 columns the details column is hidden.

## Sessions in workflows

Press **Enter** on an agent in Tree or Graph to inspect its session. The
breadcrumb shows the workflow and the full step path. Linked runs share a
timeline. Step paths and schema corrections appear beside prompt timestamps
when Taube supplies the corresponding records.

**Shift+←** and **Shift+→** move between agent steps in execution order. They
skip steps without a session and stop at either end. **←** or **Esc** returns
to the original workflow view and selection, even after visiting other steps.

From a session opened in the list, press **g** (**o** with Vim bindings) to
open the workflow at that step. This uses the same configurable `openGroup`
action as a group member. The Vim preset keeps **g** for the first line.
