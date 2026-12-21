---
title: Keyboard shortcuts
description: Keys of the default preset in the session list, the details and the dialogs.
tags: [terminal, keyboard, reference]
keywords: [keyboard shortcuts, shortcuts, keys, presets, vim, emacs, mouse, bindings]
---

# Keyboard shortcuts

These keys apply to the default preset.

| Input | Action |
| --- | --- |
| ↑ / ↓ or k / j | Select the previous or next session, expandable item or Overview member. In session details, scroll one line when there is no further expandable item in that direction. In Compare, scroll the selected answer |
| PageUp / PageDown | Move one page through filtered sessions, or scroll one page in details or help |
| Home / End or ⇧↑ / ⇧↓ | Select the first or last row of the filtered list, which can be a group row, or jump to the top or bottom of details or help |
| → or click a session | Open its details. On a group, → unfolds a folded group and opens the group details of an unfolded one |
| ← or Esc | Go back one step: from a member opened in group details to that view with the member selected, from group or session details to the list. In the list, ← folds a group or selects a member's group |
| Click a group | Fold or unfold it |
| t | Switch group details between Overview and Compare |
| w | Switch the list view: all rows, only groups or only single sessions |
| Alt+h | Cycle configured hosts in the session list (`hostFilter`) |
| Alt+o | Toggle the host overview (`hostOverview`). Use ↑ / ↓ to scroll |
| f / h / d / a | Cycle status, harness, dispatcher or caller filters in the list |
| / | Search IDs, alias, caller, dispatcher, harness, worktree name or branch, group name or member label |
| c | Clear the filters and the view in the list |
| y | Copy the worktree path from the session details |
| r | Reply to the session in details. Enter sends, Alt+Enter or Ctrl+O adds a line, Esc closes |
| i | [Interrupt and send](acting-on-sessions.md#interrupt-and-send) in the details of a running session |
| g | Open the group details of a member session (vim: o) |
| m | Toggle formatted and plain prompts and answers |
| Enter / Space | Open group or session details, or toggle the focused item |
| p or click an expandable item | Toggle a long message or tool group, or show a permission request |
| Tab / Shift+Tab | Jump to your next or previous message, wrapping at either end |
| ⇧← / ⇧→ | Select the previous or next Compare member, step through the members of a member session without wrapping, or step through the filtered session list |
| F2 | Open settings. Enable the optional **context** column under **Columns** |
| F3 or click **F3 Stop** | Ask to stop the selected live run. In group details, F3 asks to stop the group |
| ? | Open keyboard help for the active shortcuts |
| q | Quit from the list or details. In help and the permission dialog `q` does nothing; in search and the reply input it is text |
| Ctrl+C | Quit from anywhere |

A page in the overview is the number of rows visible in the selected section, **Active sessions** or **Finished sessions**. Paging can cross between active and finished sessions.

The mouse wheel scrolls the active view. If Shift with an arrow, page, Home or End
key has no binding in the active shortcuts, it acts like the plain key.

All three presets bind `w` to **View: all, groups, single** (`viewFilter`). If you already bound `w` to another action, the view switch stays unbound until you assign a key in **F2 → Shortcuts**.

All three presets bind `r` to **Reply** (`reply`). If you already bound `r` to another action, Reply stays unbound and help and settings show it as unbound. The monitor still starts. Assign a key in **F2 → Shortcuts**.

All three presets bind `i` to **Interrupt and send** (`interruptReply`). If you already bound `i` to another action, it stays unbound: help shows **Unbound** and settings show **(no keys)**. The monitor still starts. Assign a key in **F2 → Shortcuts**.

All three presets support these timeline shortcuts. Open **F2 → Shortcuts** to change **Open details / toggle item**, **Toggle item**, **Next message** or **Previous message**. An existing Space binding takes precedence over the preset toggle. If p or Tab is already assigned, the monitor tries P or n respectively.

The keyboard presets are default, vim and emacs. See [Settings](settings.md) to choose a preset or change keys.
