---
title: Terminal monitor
description: Install the terminal monitor, try the demo, choose a scope and inspect local workflows.
tags: [terminal, sessions, install, workflows]
keywords: [install, demo, scope, dispatcher, first steps, guides, workflow runs, tree, graph, journal]
---

# Terminal monitor

## Install and choose a scope

The [quick start](../README.md#quick-start) runs the published npm package with
npx. If you use the monitor often, install it globally.

```sh
npm install --global @losoft/taube-monitor
```

Then choose which sessions you want to see. A dispatcher is the identity that
owns a run.

| Command | Sessions |
| --- | --- |
| `taube-monitor` | All dispatchers, on this machine and on connected remote hosts |
| `taube-monitor --mine` | Only the calling dispatcher |
| `taube-monitor --dispatcher review` | Only the dispatcher named `review` |

The monitor needs a terminal on stdin and stdout. If you start `taube-monitor`
without arguments and one of them is redirected, it reads stdin and prints a
[report](reports.md) at the end of the input. The legacy `--monitor` flag also
starts the live monitor.

To try the current GitHub version, run the demo from there. It plays sample
Markdown and JSON conversations. `--yes` skips the install prompt of npm.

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
| [Claude Code plugin](claude-code-plugin.md) (experimental) | Count sessions and preview turns in the current conversation |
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

A workflow is a file that tells Taube which steps to run, for example one agent
that implements and another that reviews. Each local run has its own **⧉** row in
the list, with its steps below. You need a Taube CLI with `taube workflow watch`.
If the rows are missing, see [Troubleshooting](troubleshooting.md#workflows).

While a workflow runs, the row shows the current round or spread and the dispatch
budget, if Taube reports them. A spread is a step that runs once for each element
of a list. When the run has finished, the row shows the number of dispatches or
the limit it reached. The header counts workflows and sessions separately.

Running workflows start unfolded and finished ones folded.

| Key | Action |
| --- | --- |
| **←** / **→** | Fold or unfold the run |
| **Enter** | On a run, open its tree. On an indented step, open its session |
| **F3** | On a running workflow, stop it after you confirm (`taube workflow stop`). On a step, stop only its session |
| **w** | Cycle through all rows, workflows, sessions outside workflows, groups and single sessions |
| **Alt+w** | Filter by workflow name |
| **/** | Search for a name or step |
| **f** | Filter by status |
| **c** | Clear the filters |

The runs you folded or unfolded stay that way when you change the filters.

The Claude Code plugin counts sessions, not workflows.

## Workflow details

Press **Enter** on a workflow to open its details. **t** cycles through Tree,
Graph and Journal, and **Esc** returns to the run in the list.

The tree follows the active step until you move the selection with **↑** or **↓**.
**Page Up**, **Page Down**, **Home** and **End** help in long trees. **←** folds a
branch, or selects the parent if the step has no children. **→** unfolds a branch.
Completed rounds start folded. A failed run opens at the failed step if the
journal names it.

The panel below the tree shows session identifiers or details of a failure. The
public watch stream describes inputs and spread items, but it doesn't contain the
text of prompts or replies.

Press **s** or **F3** to stop a live run. The monitor asks you to confirm first.

The monitor reads the run with `taube workflow watch --id RUN` in the current
scope. Once the details show that a run has finished, a late list update can't set
it back to running. A new execution can still start.

### Preview a value

Select a transform, loop or spread and press **v** to see its value. Press **v**
again to hide it. You see up to 400 terminal cells, or less if the line is
shorter.

The monitor runs `taube workflow status RUN --values` for this. The command
returns the values of the whole run, and the monitor rejects a response larger
than 4 MiB.

### Workflow graph

Use **↑** and **↓** to follow the run from step to step. Use **←** and **→** to
compare the rounds of a loop or move across the elements of a spread. Press
**Enter** on a step with a session to open it.

If a spread is wider than the terminal, you see only a part of it, and that part
follows the selected element. The status strip summarizes the whole spread.
Dashed boxes are steps that are pending or were skipped.

### Workflow journal

The journal lists the recorded events of a run. When you open a saved run, the
monitor replays them. This also works for a finished or interrupted run, as long
as its journal is available.

Press **t** in workflow details until you reach Journal. The monitor follows new
events. Scroll up to pause, and press **End** to follow again. **f** switches
between the events of the selected step and all events. Press **Enter** on an event
with a step to go to that step in the view you came from. Resizing keeps the
selection.

You see public event metadata only. A retry says that the previous prompt was not
delivered only if the earlier attempt at that step recorded exactly that. The
details column needs a terminal with at least 102 columns.

## Sessions in workflows

Press **Enter** on an agent in Tree or Graph to open its session. The breadcrumb
shows the workflow and the full path of the step. The prompt of that
step is selected in the timeline.

**Shift+←** and **Shift+→** move between agent steps in execution order. They skip
steps without a session and stop at both ends. **←** or **Esc** returns to the
view and selection you came from, even after you visited other steps.

Linked runs share a timeline. Step paths and schema corrections appear beside the
time of a prompt if Taube recorded them. A schema correction is a prompt that
asks the agent to fix its JSON answer.

If you opened the session from the list, press **g** (**o** in the vim preset) to
open the workflow at that step. This is the same `openGroup` action as for a group
member, so you can change its key. The vim preset keeps **g** for the first line.
