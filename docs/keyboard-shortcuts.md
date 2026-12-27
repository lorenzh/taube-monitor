---
title: Keyboard shortcuts
description: Keys of the default preset for sessions, groups, workflows and dialogs.
tags: [terminal, keyboard, reference]
keywords: [keyboard shortcuts, shortcuts, keys, presets, vim, emacs, mouse, bindings]
---

# Keyboard shortcuts

Press `?` in the monitor to see the keys that are active for you. The tables
below list the default preset. There are two more presets, vim and emacs. You
choose a preset or change single keys in [Settings](settings.md).

Workflows have [their own table](#workflow-shortcuts).

| Input | Action |
| --- | --- |
| ↑ / ↓ or k / j | Select the previous or next list row, expandable item or Overview member. In session details, scroll one line when there is no further expandable item in that direction. In Compare, scroll the selected answer |
| PageUp / PageDown | Move one page through the filtered list, or scroll one page in session details or help |
| Home / End or ⇧↑ / ⇧↓ | Select the first or last row of the filtered list, or jump to the top or bottom of session details or help |
| → or click a session | Open its details. On a group, → unfolds a folded group and opens the group details of an unfolded one |
| ← or Esc | Go back one step: from a member opened in group details to that view with the member selected, from group or session details to the list. In the list, ← folds a group or selects a member's group |
| Click a group or workflow | Fold or unfold it |
| t | Switch group details between Overview and Compare |
| w | Cycle through all rows, workflows, sessions outside workflows, groups and single sessions. Without workflow runs, the cycle skips the two workflow views |
| Alt+w | Filter the list by workflow name (`workflowFilter`) |
| Alt+h | Cycle connected hosts in the session list (`hostFilter`) |
| Alt+o | Open or close the host overview (`hostOverview`). Use ↑ / ↓ to scroll |
| f / h / d / a | Cycle status, harness, dispatcher or caller filters in the list |
| / | Search IDs, alias, caller, dispatcher, harness, worktree name or branch, group name, member label, workflow name or step path |
| c | Clear the filters and the view in the list |
| y | Copy the worktree path from the session details |
| r | Reply to the session in details. Enter sends, Alt+Enter or Ctrl+O adds a line, Esc closes |
| i | [Interrupt and send](acting-on-sessions.md#interrupt-and-send) in the details of a running session |
| g | Open the group or workflow of a session (vim: o) |
| m | Switch between formatted and plain prompts and answers |
| Enter / Space | Open workflow, group or session details, or toggle the focused item |
| p or click an expandable item | Toggle a long message or tool group, or show a permission request |
| Tab / Shift+Tab | Jump to your next or previous message, wrapping at either end |
| ⇧← / ⇧→ | Select the previous or next Compare member. In session details, step through group members, workflow agent steps or the filtered session list. In the list, move one row |
| F2 | Open settings |
| F3 or click **F3 Stop** | Ask to stop the selected live run. In group details, press F3 to stop the group |
| ? | Open keyboard help for the active shortcuts |
| q | Quit from the list or details. In help and the permission dialog `q` does nothing; in search and the reply input it is text |
| Ctrl+C | Quit from anywhere |

In the list, a page is the number of rows you see in the selected section,
**Active sessions** or **Finished sessions**. Paging also moves from one section
to the other.

If Shift with an arrow, page, Home or End key isn't bound to anything, it acts
like the plain key.

## Mouse

The wheel scrolls the active view, and clicks work as listed above. There are two
exceptions. Workflow details and the host overview ignore the mouse. Group
details ignore clicks, but the wheel works. Turn mouse control off in
**F2 → General**.

## When a key is already taken

You can bind your own keys in **F2 → Shortcuts**. If your key is already the
preset key of another action, the monitor handles it in one of three ways.

**The other action moves to a second key.** This applies to three actions:

| Action | Preset key | Second key |
| --- | --- | --- |
| **Toggle item** (`togglePrompt`) | p | P |
| **Next message** (`nextPrompt`) | Tab | n |
| **Caller filter** (`callerFilter`) | a | A |

If the second key is taken too, the action has no key.

**The other action loses its key.** Help then shows **Unbound** and settings show
**(no keys)**. The monitor still starts. Assign a new key in **F2 → Shortcuts**.
This applies to:

- Reply (`reply`), Interrupt and send (`interruptReply`) and Copy path (`copyPath`)
- Open group (`openGroup`) and Switch view (`switchView`)
- the list view switch (`viewFilter`) and the filters `workflowFilter` and `hostFilter`
- the host overview (`hostOverview`), `workflowValue` and `workflowStop`
- **Previous message** (`previousPrompt`), if you bind Shift+Tab to something else

If you bind Space, **Open details / toggle item** (`toggleDetails`) keeps only
Enter.

**For all other actions, the key counts as a duplicate.** Settings won't save it.
If the duplicate is in the settings file, the monitor doesn't start and prints
`Duplicate keyboard binding`. Give the other action a different key first.

## Workflow shortcuts

| View | Input | Action |
| --- | --- | --- |
| [List](terminal-monitor.md#workflow-runs-in-the-list) | ← / → | Fold or unfold a workflow |
| List | Enter | Open the workflow tree or the session for an indented step |
| List | F3 | Ask to stop the selected workflow. On a step, stop only its session |
| [Workflow details](terminal-monitor.md#workflow-details) | t | Cycle through Tree, Graph and Journal |
| Tree or Graph | v | Show or hide the value preview for a transform, loop or spread |
| Workflow details | s / F3 | Ask to stop the running workflow |
| Workflow details | Esc | Return to the run in the list |
| Tree | ↑ / ↓, PageUp / PageDown, Home / End | Select a step and stop following the active step |
| Tree | ← / → | Fold or unfold a branch. On a step without children, ← selects its parent |
| [Graph](terminal-monitor.md#workflow-graph) | ↑ / ↓ | Move through the execution order |
| Graph | ← / → | Move between loop rounds or spread elements |
| Tree or Graph | Enter | Open the selected agent step’s session |
| [Journal](terminal-monitor.md#workflow-journal) | ↑ | Scroll up and pause |
| Journal | End | Jump to the latest event and follow again |
| Journal | f | Switch between the events of the selected step and all events |
| Journal | Enter | Return to the event’s step in the preceding view |
| [Step session](terminal-monitor.md#sessions-in-workflows) | ⇧← / ⇧→ | Move between agent steps in execution order, skipping steps without sessions |
| Step session | ← / Esc | Return to the original view and selection |
| Step session opened from the list | g (vim: o) | Open the workflow at this step |
