---
title: Claude Code plugin
description: Install the Claude Code plugin and inspect Taube sessions for the current conversation.
tags: [claude-code, plugin, sessions]
keywords: [install, Claude Code, taube-sessions, prompt hint, prompt, turns, caller]
---

# Claude Code plugin

The plugin adds a count of running and total sessions to the prompt hint. The
hint appears in the Claude Code terminal and local Desktop Code tab.
Open `/taube-sessions` to see sessions for the current Claude conversation.

Use a trusted workspace and a Claude Code build with function-hook modules
enabled. The plugin uses the early-access API in Claude Code 2.1.334. Put a
local Taube CLI on the Claude process’s PATH. The CLI must support
`sessions list` and `sessions turns`.

## Install

Add the GitHub marketplace and install the plugin.

```sh
claude plugin marketplace add lorenzh/taube-monitor
claude plugin install taube-monitor@taube-monitor
```

Restart the local Code session after installation. To try a checkout directly,
use `--plugin-dir` to load the plugin from the repository root.

```sh
claude --plugin-dir ./plugins/taube-monitor
```

## Use the pane

The pane shows up to five sessions per page. Use **Previous page** or **Next page**
to browse. Click a session or press its number (1–5) on the current page while
the pane has focus. Details show the
Taube ID, harness, status, working directory and confirmed model when available.
Choose **Show turns** (`t`) to read the five newest turns. Each preview shows
up to 300 prompt characters and 600 answer characters.

Press `t` again to hide the turns and keep session details open. Choose
**Back to sessions** (`b`) to return to the list. Tab and Enter
operate the pane buttons. Esc closes the focused pane.

## Session scope

The plugin uses the session ID from the Claude host. It passes
`--caller-harness claude --caller-session-id ID` to both session list and turn
reads. Each conversation sees its own records, even if they share a project
or `TAUBE_DISPATCHER`.

If a record has no caller, it appears only when its dispatcher matches
`claude:ID` for the current conversation. Records with an explicit unknown
caller stay unknown. If Taube rejects the caller flags as unsupported, the
pane shows **Legacy CLI**. In this mode, the plugin uses only that exact
dispatcher to read records without a caller.

The pane reports read errors separately from an empty list. A missing Claude
session ID makes the pane unavailable. The
[Taube home settings](terminal-monitor.md#taube-home) also apply.

## Refresh and read limits

The plugin checks the current scope every four seconds, including while Claude
is idle. After repeated failures, it waits up to 32 seconds between attempts
for the affected read. It keeps up to 32 sessions in Taube’s newest-first
order. It counts all matching rows in a valid snapshot. Sessions with an
unfamiliar status stay visible and count toward the total. Only sessions
marked `running` count as running.

Each Taube command has a two-second timeout. The reader rejects truncated output
and JSON over 1,048,576 UTF-16 code units. A temporary read failure keeps the
last successful data for the same conversation and Taube home. The pane marks
the old data as stale and keeps your place. Changing scope or losing the
caller identity clears the pane. A successful list removes pruned sessions.

The plugin reads turn history only when you open the turn previews.
The slash command and hint carry no prompts or answers into the Claude
conversation. The plugin runs Taube locally. It checks the CLI version before
reading a custom Taube home.

See [development checks](development/README.md#claude-code-plugin-checks) for plugin changes.
