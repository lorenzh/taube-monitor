---
title: Act on sessions
description: Reply to a session, interrupt a running turn, see permission requests and stop a run.
tags: [terminal, sessions, reply]
keywords: [reply, interrupt, interrupt and send, permissions, permission requests, stop, dispatcher, force]
---

# Act on sessions

Reply, **Interrupt and send**, and stop use the selected run's host and
dispatcher scope. If that host's watch disconnects, its last rows stay visible
and these actions become available again after a fresh snapshot. Actions on
hosts with fresh watches can still proceed. Use the
[host overview](keyboard-shortcuts.md) to check watch freshness.

## Reply to a session

Press `r` in session details to open the reply input. It replaces the facts
line at the bottom of the details. While the input is open, every key goes to
it: navigation keys, F2 and F3 do nothing, and only Ctrl+C still quits the
monitor.

| Key | Action |
| --- | --- |
| Enter | Send the reply |
| Alt+Enter or Ctrl+O | Add a line |
| Backspace | Erase the last character |
| Esc | Close the input without sending |

The monitor turns on bracketed paste. Pasted text keeps its line breaks, and a
Return inside a paste adds a line instead of sending.

Every reply runs one command, with the reply text on stdin:

```sh
taube dispatch --session ID --dispatcher DISPATCHER --detach --output json
```

`DISPATCHER` is the dispatcher that Taube recorded for the run. The footer of
the input names the expected effect:

| Status of the selected run | Footer | Effect |
| --- | --- | --- |
| running | queue follow-up | Taube queues the reply for the current run |
| completed | resume (new run) | Taube resumes the conversation in a new run |
| failed, interrupted | continue (new run) | Taube continues the conversation in a new run |

Taube picks the effect again when it reads the reply, so its receipt decides.
A queued reply appears at once in the timeline as your message with `queued`.
When Taube reports the message, the timeline shows its delivery. If an older
Taube returns no message ID, the monitor reports that Taube accepted the reply
and the timeline shows the delivery when it arrives. A reply that starts a new
run shows the new run ID.

Before it sends, the monitor checks the latest run of the conversation again.
If Taube rejects the reply, for example because the run ended meanwhile, the
input shows the error and keeps your text. After the Taube watch ends, the
monitor keeps your text and refuses to send, because the run status on screen
may be out of date.

The reply is unavailable for a queued run ("Reply available after start"), for
an unknown status, for a run without an ACP ID and for a run without a recorded
dispatcher. Press `r` on such a run to see the reason.

A run that Taube dispatched with `--permission-mode caller` sends its
permission requests to the caller that dispatched it. A new run from the
monitor would send them to the monitor, where nobody answers. So a reply to a
completed, failed or interrupted caller-mode run adds `--permission-mode deny`,
and the footer says "permission requests will be denied unless the run's
allowances cover them". A reply to a running caller-mode run keeps the run's
mode, because Taube does not allow a mode change for a running session.

Replies need the live monitor. In the demo, the input opens but sends nothing.

## Interrupt and send

Press `i` in the details of a running session to redirect it. The reply input
opens in interrupt mode, and Enter asks for a confirmation because the running
turn will be cancelled. Press Enter again to send, or Esc to return to your
text. The monitor then runs this command with your text on stdin:

```sh
taube sessions send ID --interrupt SCOPE
```

`SCOPE` is the Taube flag for the monitor's scope: `--all` when you started the
monitor without a scope flag, `--mine` with `--mine`, and `--dispatcher ID` with
`--dispatcher ID`. `taube-monitor` itself has no `--all` flag and rejects it.

The monitor acts as the dispatcher of its own environment, whatever sessions it
watches: `TAUBE_DISPATCHER`, or else the Codex or Claude Code session ID when
exactly one is set. Without either, if a Codex, Claude Code or Grok
conversation ID is set, it asks `taube surfaces --caller` for the harness that
runs it, which ignores IDs inherited from a parent process. Without such an ID
it does not ask. A detected caller owns no run, so the action needs `--force`.
In a plain terminal there is no identity, so set one to enable the action:

```sh
TAUBE_DISPATCHER=review taube-monitor
```

| Owner of the run | Confirmations | Command |
| --- | --- | --- |
| You | One | No `--force` |
| Another dispatcher | Two, with `owned by NAME – needs --force` | Adds `--force` |
| None recorded | Two, with `no owner recorded – needs --force` | Uses `--all --force` |

The action is available only for a running run with an ACP ID. Press `i` to see
why it is unavailable. If the run ends or changes owner while you confirm, the
monitor drops the confirmation and keeps your text.

| Result | What the monitor does |
| --- | --- |
| Delivered | Closes the input. Your message is the next turn |
| Queued | No turn was running, or it ended first. The message waits as an ordinary follow-up |
| Forced stop | Keeps your text and reports that the run ended and the message was discarded |
| Error | Keeps your text and explains the Taube error, such as another pending interrupt or a run that does not support interrupt |

If the monitor cannot read a result, delivery is unknown. Check the timeline
before you send again. Interrupt requires Taube 0.7.0 or later. In the demo,
the confirmation opens but sends nothing.

## Permission requests

A ⚑ in the status column marks a run with a pending permission request
(`!perm` with `LC_ALL=C`). The
timeline shows each request as a permission block with its outcome. Select the
block with ↑/↓ and press Enter, Space or `p` to see the description that Taube
recorded in the turn journal, the status and the request ID. If the
description is longer than the dialog, the keys for moving up and down, paging
and jumping to the first or last line scroll it, and so does the mouse wheel
when mouse control is on. With the default bindings these are ↑/↓, Page
Up/Page Down and Home/End. The bottom line of the dialog shows the keys of
your active bindings. Esc closes the dialog.

Permissions are read-only in the monitor. It does not answer them and makes no
permission-channel calls. The caller that dispatched the run decides.

## Stop a run

To stop a running or queued session, select it and press F3. If you are
reading an earlier turn, the dialog still shows the latest Taube run ID.
Press Enter to confirm or Esc to cancel. If the run changes while you confirm,
the monitor cancels the request. When Taube reports the final status, the
monitor shows it in the session list.

Stop requires a Taube CLI with `taube sessions stop` support. It is available
only in the live terminal monitor. Press q or Ctrl+C to quit the monitor and
leave Taube runs active.
