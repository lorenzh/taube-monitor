---
title: Claude Code plugin
description: Install the Claude Code plugin and inspect Taube sessions for the current conversation.
tags: [claude-code, plugin, sessions]
keywords: [install, Claude Code, taube-sessions, prompt hint, prompt, turns, caller]
---

# Claude Code plugin

With the plugin, you see the Taube sessions of your current Claude conversation
without leaving Claude Code. The prompt hint counts running and total sessions,
such as `Taube 1/3 running`. Enter `/taube-sessions` to open them in a pane. Both
work in the Claude Code terminal and the local Desktop Code tab.

You need:

- a trusted workspace
- a Claude Code build with function-hook modules enabled. The plugin uses the
  early-access API in Claude Code 2.1.334.
- a local Taube CLI on the PATH of the Claude process, with `sessions list` and
  `sessions turns`

## Install

Add the GitHub marketplace and install the plugin.

```sh
claude plugin marketplace add lorenzh/taube-monitor
claude plugin install taube-monitor@taube-monitor
```

Then restart the local Code session.

To try a checkout without installing it, run this from the repository root.

```sh
claude --plugin-dir ./plugins/taube-monitor
```

## Use the pane

Click a session, or press its number (1–5) while the pane has focus. You see its
Taube ID, harness, status, working directory and, if Taube reports it, the
confirmed model. The pane shows up to five sessions per page. Use **Previous
page** and **Next page** to browse.

Choose **Show turns** (`t`) to read the five newest turns. Each preview shows up
to 300 characters of the prompt and 600 of the answer. Press `t` again to hide
the turns.

Choose **Back to sessions** (`b`) to return to the list. Tab and Enter work on
the buttons too. Esc closes the focused pane.

## Session scope

Each conversation sees only its own sessions, even if several conversations
share a project or `TAUBE_DISPATCHER`. The plugin takes the session ID from
Claude and passes `--caller-harness claude --caller-session-id ID` whenever it
reads the session list or turns.

Some records have no caller. They appear only if their dispatcher is
`claude:ID` for the current conversation. Records whose caller is explicitly
unknown don't appear.

An older Taube may not know the caller flags. Then the pane shows **Legacy CLI**,
and the plugin reads only records without a caller from exactly that dispatcher.

If the pane can't read the sessions, it says so. It doesn't show an empty list
instead. Without a Claude session ID, the pane is unavailable. The
[Taube home settings](settings.md#taube-home) also apply to the plugin.

## Refresh and read limits

The plugin checks for changes every four seconds, also while Claude is idle. If a
read keeps failing, the plugin waits longer between attempts, up to 32 seconds.

| Limit | Value |
| --- | --- |
| Sessions in the pane | The first 32 in Taube's newest-first order. The count includes all matching sessions |
| Time per Taube command | Two seconds |
| Output per Taube command | 1,048,576 UTF-16 code units of JSON. The plugin rejects longer or truncated output |

Only sessions with the status `running` count as running. A session with an
unfamiliar status stays visible and counts toward the total.

After a failed read, the pane keeps the last data of the same conversation and
Taube home, marks it as stale and keeps your place. If the scope changes or the
caller identity is lost, the pane is cleared. Sessions that Taube has pruned
disappear with the next successful read.

The plugin runs Taube locally and reads turns only when you open them. Neither
the command nor the hint puts prompts or answers into your Claude conversation.
Before the plugin reads a custom Taube home, it checks the CLI version.

To change the plugin, see the
[development checks](development/README.md#claude-code-plugin-checks).
