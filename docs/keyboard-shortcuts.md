---
title: Keyboard shortcuts
description: Keys of the default preset for sessions, groups, workflows and dialogs.
tags: [terminal, keyboard, reference]
keywords: [keyboard shortcuts, shortcuts, keys, presets, vim, emacs, mouse, bindings]
---

# Keyboard shortcuts

These keys apply to the default preset. See also [Workflow shortcuts](#workflow-shortcuts).

| Input | Action |
| --- | --- |
| ↑ / ↓ or k / j | Select the previous or next list row, expandable item or Overview member. In session details, scroll one line when there is no further expandable item in that direction. In Compare, scroll the selected answer |
| PageUp / PageDown | Move one page through the filtered list, or scroll one page in details or help |
| Home / End or ⇧↑ / ⇧↓ | Select the first or last row of the filtered list, or jump to the top or bottom of details or help |
| → or click a session | Open its details. On a group, → unfolds a folded group and opens the group details of an unfolded one |
| ← or Esc | Go back one step: from a member opened in group details to that view with the member selected, from group or session details to the list. In the list, ← folds a group or selects a member's group |
| Click a group | Fold or unfold it |
| t | Switch group details between Overview and Compare |
| w | Cycle through all rows, workflows, sessions outside workflows, groups and single sessions. Without workflow runs, the cycle skips the two workflow views |
| Alt+w | Filter the list by workflow name (`workflowFilter`) |
| Alt+h | Cycle connected hosts in the session list (`hostFilter`) |
| Alt+o | Toggle the host overview (`hostOverview`). Use ↑ / ↓ to scroll |
| f / h / d / a | Cycle status, harness, dispatcher or caller filters in the list |
| / | Search IDs, alias, caller, dispatcher, harness, worktree name or branch, group name, member label, workflow name or step path |
| c | Clear the filters and the view in the list |
| y | Copy the worktree path from the session details |
| r | Reply to the session in details. Enter sends, Alt+Enter or Ctrl+O adds a line, Esc closes |
| i | [Interrupt and send](acting-on-sessions.md#interrupt-and-send) in the details of a running session |
| g | Open the group or workflow of a session (vim: o) |
| m | Toggle formatted and plain prompts and answers |
| Enter / Space | Open workflow, group or session details, or toggle the focused item |
| p or click an expandable item | Toggle a long message or tool group, or show a permission request |
| Tab / Shift+Tab | Jump to your next or previous message, wrapping at either end |
| ⇧← / ⇧→ | Select the previous or next Compare member. In session details, step through group members, workflow agent steps or the filtered session list |
| F2 | Open settings. Enable the optional **context** column under **Columns** |
| F3 or click **F3 Stop** | Ask to stop the selected live run. In group details, F3 asks to stop the group |
| ? | Open keyboard help for the active shortcuts |
| q | Quit from the list or details. In help and the permission dialog `q` does nothing; in search and the reply input it is text |
| Ctrl+C | Quit from anywhere |

A page in the overview is the number of rows visible in the selected section, **Active sessions** or **Finished sessions**. Paging can cross between active and finished sessions.

The mouse wheel scrolls the active view. If Shift with an arrow, page, Home or End
key has no binding in the active shortcuts, it acts like the plain key.

All three presets bind `w` to the list view switch (`viewFilter`). If you already bound `w` to another action, the view switch stays unbound until you assign a key in **F2 → Shortcuts**.

All three presets bind `r` to **Reply** (`reply`). If you already bound `r` to another action, Reply stays unbound and help and settings show it as unbound. The monitor still starts. Assign a key in **F2 → Shortcuts**.

All three presets bind `i` to **Interrupt and send** (`interruptReply`). If you already bound `i` to another action, it stays unbound: help shows **Unbound** and settings show **(no keys)**. The monitor still starts. Assign a key in **F2 → Shortcuts**.

All three presets support these timeline shortcuts. Open **F2 → Shortcuts** to change **Open details / toggle item**, **Toggle item**, **Next message** or **Previous message**. An existing Space binding takes precedence over the preset toggle. If p or Tab is already assigned, the monitor tries P or n respectively.

The keyboard presets are default, vim and emacs. See [Settings](settings.md) to choose a preset or change keys.

## Workflow shortcuts

| View | Input | Action |
| --- | --- | --- |
| [List](terminal-monitor.md#workflow-runs-in-the-list) | ← / → | Fold or unfold a workflow |
| List | Enter | Open the workflow tree or the session for an indented step |
| List | F3 | Ask to stop the selected workflow. On a step, stop only its session |
| [Workflow details](terminal-monitor.md#workflow-details) | t | Cycle through Tree, Graph and Journal |
| Workflow details | v | Show or hide the value preview for a transform, loop or spread |
| Workflow details | s / F3 | Ask to stop the running workflow |
| Workflow details | Esc | Return to the run in the list |
| Tree | ↑ / ↓ | Select a step and stop following the active step |
| Tree | ← / → | Fold or unfold a branch. On a leaf, ← selects its parent |
| [Graph](terminal-monitor.md#workflow-graph) | ↑ / ↓ | Move through the execution order |
| Graph | ← / → | Move between loop rounds or spread elements |
| Tree or Graph | Enter | Open the selected agent step’s session |
| [Journal](terminal-monitor.md#workflow-journal) | ↑ / End | Scroll up to pause or jump to the latest event and resume following |
| Journal | f | Switch between the selected step’s events and all events |
| Journal | Enter | Return to the event’s step in the preceding view |
| [Step session](terminal-monitor.md#sessions-in-workflows) | ⇧← / ⇧→ | Move between agent steps in execution order, skipping steps without sessions |
| Step session | ← / Esc | Return to the original view and selection |
| Step session opened from the list | g (vim: o) | Open the workflow at this step |
