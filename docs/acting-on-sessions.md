---
title: Act on sessions
description: Reply to a session, interrupt a running turn, see permission requests and stop a run.
tags: [terminal, sessions, reply]
keywords: [reply, interrupt, interrupt and send, permissions, permission requests, stop, dispatcher, force]
---

# Act on sessions

You can reply to a session, redirect it while it works, or stop it. The monitor
sends each action to the host and dispatcher of the selected run. A dispatcher
is the identity that owns a run.

If the watch of a host disconnects, its last rows stay visible, but you can't
act on them until the monitor has a fresh snapshot. Sessions on other hosts
aren't affected. The
[host overview](reading-sessions.md#sessions-across-hosts) (Alt+o) shows which
watches are fresh.

## Reply to a session

Open the session and press `r`. The reply input appears at the bottom of the
details. Type your message and press Enter.

| Key | Action |
| --- | --- |
| Enter | Send the reply |
| Alt+Enter or Ctrl+O | Add a line |
| Backspace | Erase the last character |
| Esc | Close the input without sending |

You can paste text with line breaks. A Return inside a paste adds a line and
doesn't send.

While the input is open, every key goes to it. Navigation keys, F2 and F3 do
nothing, and only Ctrl+C still quits the monitor. If mouse control is on, the
wheel still scrolls the timeline.

What your reply does depends on the status of the run. The footer of the input
tells you what to expect:

| Status of the selected run | Footer | Effect |
| --- | --- | --- |
| running | queue follow-up | Taube queues the reply for the current run |
| completed | resume (new run) | Taube resumes the conversation in a new run |
| failed, interrupted | continue (new run) | Taube continues the conversation in a new run |

Taube decides again when it reads the reply, so its receipt counts, not the
footer.

### After you send

A queued reply appears at once in the timeline as your message with `queued`.
The timeline shows the delivery as soon as Taube reports it. An older Taube may
return no message ID. Then the monitor only says that Taube accepted the reply,
and the timeline shows the delivery when it arrives. If the reply starts a new
run, you see the new run ID.

Right before it sends, the monitor checks the latest run of the conversation
again. If Taube rejects the reply, for example because the run has ended in the
meantime, the input shows the error and keeps your text. It also keeps your
text and doesn't send after the Taube watch has ended, because the status on
screen may be out of date.

### When you can't reply

Press `r` anyway to see the reason. You can't reply to a run that

- is still queued ("Reply available after start")
- has an unknown status
- has no ACP ID (the ID of the session in its harness)
- has no recorded dispatcher

In the demo, the input opens but sends nothing.

### Permission requests after a reply

A run that was dispatched with `--permission-mode caller` sends its permission
requests to the caller that dispatched it. If the monitor starts a new run, it
becomes the caller, and nobody answers there. That's why a reply to a completed,
failed or interrupted caller-mode run adds `--permission-mode deny`. The footer
then says "permission requests will be denied unless the run's allowances cover
them".

A reply to a running caller-mode run keeps the mode of the run, because Taube
doesn't allow a mode change for a running session.

### The command behind a reply

Every reply runs this command, with your text on stdin:

```sh
taube dispatch --session ID --dispatcher DISPATCHER --detach --output json
```

`DISPATCHER` is the dispatcher that Taube recorded for the run. For a session on
a remote host, the monitor adds the flags for that host.

## Interrupt and send

Use this when an agent is on the wrong track and you don't want to wait for the
end of its turn. It cancels the running turn and starts your message as the next
one. You need Taube 0.7.0 or later.

1. Open the running session and press `i`. The reply input opens in interrupt
   mode.
2. Type your message and press Enter. The monitor asks for a confirmation,
   because the running turn will be cancelled.
3. Press Enter again to send, or Esc to go back to your text.

| Result | What the monitor does |
| --- | --- |
| Delivered | Closes the input. Your message is the next turn |
| Queued | Closes the input. No turn was running, or it ended first, so your message waits as an ordinary follow-up |
| Forced stop | Keeps your text and reports that the run ended and the message was discarded |
| Error | Keeps your text and explains the Taube error, such as another pending interrupt or a run that does not support interrupt |

If the monitor can't read a result, it doesn't know whether the message arrived.
Check the timeline before you send again.

The action needs a running run with an ACP ID. Press `i` to see why it isn't
available. If the run ends or changes owner while you confirm, the monitor drops
the confirmation and keeps your text. In the demo, the confirmation opens but
sends nothing.

### Tell Taube who you are

Taube wants to know who interrupts. A plain terminal has no identity, so set one
when you start the monitor:

```sh
TAUBE_DISPATCHER=review taube-monitor
```

If you interrupt a run of another dispatcher, you confirm twice:

| Owner of the run | Confirmations | Command |
| --- | --- | --- |
| You | One | No `--force` |
| Another dispatcher | Two, with `owned by NAME – needs --force` | Adds `--force` |
| None recorded | Two, with `no owner recorded – needs --force` | Uses `--all --force` |

Your identity comes from the environment of the monitor. It doesn't matter which
sessions you watch. The monitor looks in this order:

1. `TAUBE_DISPATCHER`.
2. The Codex or Claude Code session ID, if exactly one of them is set.
3. If a Codex, Claude Code or Grok conversation ID is set, it asks
   `taube surfaces --caller` which harness runs it. Taube ignores IDs that were
   inherited from a parent process. A caller found this way owns no run, so the
   action needs `--force`.

If none of the three IDs is set, the monitor doesn't ask Taube, and the action
stays unavailable.

### The command behind an interrupt

The monitor runs this command with your text on stdin:

```sh
taube sessions send ID --interrupt SCOPE
```

`SCOPE` depends on how you started the monitor:

| Start | `SCOPE` |
| --- | --- |
| No scope flag | `--all` |
| `--mine` | `--mine` |
| `--dispatcher ID` | `--dispatcher ID` |

`--all` is a flag of Taube. `taube-monitor` itself doesn't have it and rejects
it. For a session on a remote host, the monitor adds the flags for that host.

## Permission requests

A ⚑ in the status column means that a run waits for permission (`!perm` with
`LC_ALL=C`). The monitor shows the request, but it can't answer it and makes no
permission-channel calls. The caller that dispatched the run decides.

The timeline shows each request as a block with its outcome. Select the block
with ↑/↓ and press Enter, Space or `p`. A dialog shows the description from the
turn journal, the status and the request ID. Esc closes it.

If the description is longer than the dialog, scroll with ↑/↓, Page Up/Page Down
and Home/End, or with the mouse wheel when mouse control is on. These are the
default keys. The bottom line of the dialog shows yours.

## Stop a run

Select a running or queued session and press F3. The dialog shows the latest
Taube run ID, also when you are reading an earlier turn. Press Enter to stop the
run or Esc to cancel. If the run changes while you confirm, the monitor cancels
the request. The session list shows the final status as soon as Taube reports it.

To stop a whole group, press F3 in its
[group details](reading-sessions.md#group-details). For workflows, see
[Workflow details](terminal-monitor.md#workflow-details).

You need a Taube CLI with `taube sessions stop`. In the demo, F3 does nothing.

If you only want to close the monitor, press q or Ctrl+C. Your Taube runs keep
going.
