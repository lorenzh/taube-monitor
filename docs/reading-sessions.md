---
title: Read sessions
description: Browse the session list, compare group members and read session details and transcripts.
tags: [terminal, sessions, transcript]
keywords: [session list, groups, group details, worktree, session details, transcript, timeline, interrupted turns, clipboard]
---

# Read sessions

## Session list

The list has two sections, **Active sessions** and **Finished sessions**. Select
a session and press Enter to read it. These columns need an explanation:

| Column | What it shows |
| --- | --- |
| **ACP ID** | The ID of the session in its harness, the agent it runs in |
| **Harness** | The agent that got the task |
| **Alias** | The optional name from Taube's `--request-id` |
| **Project** | The recorded project root, or the directory Taube was called from if no root was recorded |

You choose the columns in [Settings](settings.md#columns).

### Search and filter

Press `/` to search, or filter with `f` (status), `h` (harness), `d` (dispatcher)
and `a` (caller). `c` clears all filters. The
[shortcut table](keyboard-shortcuts.md) lists every filter.

`f` also cycles through `queued` and `worktree`. The `worktree` filter shows all
sessions that run in a Git worktree, whatever their status is. Their
**Target cwd** cells show `⑂` and the worktree name. Search matches the worktree
name and branch too. If your terminal font lacks `⑂`, start the monitor with
`LC_ALL=C`. It then shows `wt:`.

### Queued sessions

A queued session waits for a free slot. It shows `◌ WAIT` under **Active
sessions**, with the oldest first. If Taube reports the queue position, you see
it when it fits, such as `◌ WAIT #1`. **Started** is empty, and **Duration** shows
how long the session has been waiting. Once it starts, **Duration** measures the
run time.

### Quiet sessions

If Taube has reported no activity of a running session for five minutes, its
**Status** shows `quiet 7m` (`q7m` or `q` in a narrow cell). The mark disappears
when Taube reports activity again.

Sessions that wait for permission don't get the mark, and neither do groups.
Older Taube records have no activity time, so they have no mark either. If the
clock of a remote host is wrong, the duration can be off. The monitor ignores
times in the future.

### Other marks in the status column

- `↻2` beside the status means that two turns of the run were
  [interrupted](acting-on-sessions.md#interrupt-and-send). The run keeps its own
  status. A redirected run stays running, and the section totals count runs only
  by their final status. In a narrow column, a symbol replaces the word, such as
  `●↻2`. With `LC_ALL=C` you see `~` instead of `↻`. The
  [timeline](#interrupted-turns) shows who interrupted each turn.
- `⚑` means that the run waits for
  [permission](acting-on-sessions.md#permission-requests).
- A status that the monitor doesn't know appears as it is, under **Active
  sessions**.

### Sessions across hosts

If Taube is connected to other machines, their sessions appear in the same list.
The same dispatcher scope applies to all hosts. The **Host** column shows where a
session runs. If you use your own column list,
[add Host in Settings](settings.md#columns). Taube marks remote hosts as
experimental.

Press **Alt+h** to cycle the host filter. Press **Alt+o** to compare the hosts, for
example before you start a job. You see free slots, load per core and free memory
in bytes. `unbounded` means that the host has no slot limit. `unknown` means that
the host reported no value.

Two hosts can use the same session or group ID. The monitor keeps their rows
apart, and groups are also separate for each dispatcher. A linked timeline follows
the resume links between runs with the same ACP session ID on one host. The
details show **Origin** if Taube reports the hostname that started the run.

**If a host disconnects,** its last rows stay visible while the other hosts keep
updating. Its rows no longer count as live. Press **Alt+o** to see the command
that reconnects it, for example `taube hosts connect berry`, and run it in your
own terminal. The monitor never opens SSH connections and never asks for
credentials.

**Close the monitor before you run `taube hosts disconnect NAME`.** Its watch keeps
the shared SSH connection from timing out while idle, and the command can wait
for that watch. `--force` doesn't wait, but it also interrupts everyone else who
uses the connection.

What happens in the background:

- Every 15 seconds the monitor checks `taube hosts --connected --json`. If a
  connection is gone from that list, the monitor stops its watch.
- Remote watches and actions use `--connected-only` and the observed
  `--master-generation`. If Taube lacks this capability, you see only local
  sessions.
- After a broken stream, the monitor waits 1 to 30 seconds, checks the connection
  again and loads a new snapshot.

### Groups

A group dispatch sends one brief to several agents (`taube dispatch --group`). The
list shows it as one row marked `∥`, with its members below. You need Taube 0.6.0
or later.

| Row | Name / member | Harness | Progress | Target cwd |
| --- | --- | --- | --- | --- |
| Group | `▾ ∥` or `▸ ∥` and the group name | Number of agents | Completed, failed and interrupted members, such as `1/4 done · 1 failed` | Shared working directory |
| Member | The member's label, such as `codex` or `claude-2` | Member harness | Model and effort | Member worktree, `⑂` and its name |

Press `→` to unfold a group and `←` to fold it. On a member, `←` selects the
group. Press `→` or Enter on a member to open its session details. The vim preset
uses `l` and `h` the same way. Running and queued groups start unfolded, finished
groups start folded.

The group row shows a combined status. The group is running while a member runs,
and queued while a member waits. It finishes when all members have finished. A
member that waits for a slot shows `◌ WAIT` without a start time. Members appear
in the order of the dispatch, and a resumed member stays one row.

In the section heading, a group counts once, folded or not. Two groups with the
same name stay apart if their host or dispatcher differs.

The search and the status, harness, dispatcher and caller filters look at the
members. You see a group when at least one member matches. Search also finds the
group name and the member labels.

`w` changes what the list shows: all rows, groups or single sessions. With
[workflow runs](terminal-monitor.md#workflow-runs-in-the-list) in the list, it also
offers workflows and sessions outside workflows, and Alt+w filters by workflow
name.

With `LC_ALL=C`, the monitor shows `||`, `v` and `>` instead of `∥`, `▾` and `▸`.

### Group details

Press Enter on a group row to open its details. `→` does the same on an unfolded
group. There are two views, and `t` switches between them.

**Overview** lists the members in dispatch order. Select one with `↑` and `↓` to
see its session, worktree, active tool and last message below the table.

- Context is the number of tokens in the context window right now.
- Tools counts the calls that the turn records contain.
- Options shows the requested and applied session modes if Taube recorded them.
  It appears on a wide terminal.
- Reported cost adds up the costs that the adapters reported, by unit. It includes
  all members, also those outside the visible rows. Each member counts once, with
  its current run. The total is marked as partial if a member reported no cost.
- `—` means that a value is missing.

**Compare** shows the last answer of each started member. With at least 104 columns
you see the answers side by side. On a narrower terminal you see one answer, with
tabs for the others. Shift+Left and Shift+Right select a member, and the up and
down arrows scroll its answer. Queued members appear in the section heading until
they start.

The monitor reads turns live only for what you see: the selected member in
Overview, or the visible running members in Compare.

Enter opens the selected session. `←` brings you back to the same member and view,
and `←` again to the list. In all presets, `t` is bound to `switchView`. If another
action already uses `t`, assign a key in **F2 → Shortcuts**.

To stop a live group, press F3 and confirm with Enter. The monitor loads the group
again and asks Taube to stop each running or queued run, using its recorded
dispatcher. The page shows which members failed to stop. F3 needs a recorded
dispatcher for the group and for each active member.

### Member sessions

The session details of a group member tell you which group it belongs to.

- **The title** is a breadcrumb such as `Group cmp-parser › claude › Session
  details`. On a narrow terminal it first drops the mode badge, then shortens to
  `Group cmp-parser › claude` and `cmp-parser › claude`, and finally falls back to
  `Session details`.
- **Session / run** adds the group and position, such as
  `cmp-parser · member 2 of 4`.
- **The worktree path and branch** follow below, such as
  `.worktrees/cmp-parser.claude on taube/cmp-parser.claude`. The path is relative
  to the project. A worktree outside the project shows its full path. The start of
  the branch and the changes are further down under **Worktree**.
- **The first prompt** is the brief that all members received. Its time line ends
  with `· group brief`.

Shift+Left and Shift+Right open the previous or next member in dispatch order,
also one that a list filter hides. They stop at the first and last member. The
list keeps its filters when you return. The details of a hidden member stay open
as long as Taube still lists it. In
[workflow sessions](terminal-monitor.md#sessions-in-workflows) the same keys move
between agent steps, and in all other sessions through the filtered list.

`←` goes back to where you came from. From the list, that's the list. From group
details, the key line reads `← back to cmp-parser`, and you return to the same view
with the current member selected. A queued member has no column in Compare, so
Compare marks it in brackets in its member bar, such as `[claude-2] queued`. If
the queued names don't fit, the selected one stays whole and the others count as
`+N more`.

Press `g` to open the group details from any member session. The vim preset uses
`o`, because `g` jumps to the first line there. If another action already uses this
key, **Open group** (`openGroup`) has no key. Assign one in **F2 → Shortcuts**.

## Session details

The top of the details tells you where a session came from and where it works.

| Group | Fields |
| --- | --- |
| Session / run | ACP session, Taube ID and alias |
| Caller / dispatcher | Caller host, caller ID, caller source and dispatcher |
| Directories | Project, invocation directory and target working directory |
| Worktree | Branch, starting commit and ref, changes and worktree state |
| [Repository delivery](#repository-delivery) | Repository source, result and delivery status |

On a wide terminal, the first two groups sit side by side. Missing caller and
invocation data appear as unknown. Times use your local time zone.

**Worktree.** **Target cwd** shows the full worktree path. **Worktree** shows the
branch and where it started. After the run ends, you see `not merged` if Taube
reports that, and `removed` if the worktree is gone. **Changes** updates while the
run works, and shows `—` until Taube reports a first sample. **Started with
uncommitted changes** means that the original checkout had uncommitted changes
that are missing in the worktree.

Press `y` to copy the worktree path. Your terminal has to support clipboard writes
through OSC 52. You can change the key of **Copy path** under **F2 → Shortcuts**. If
another action already uses `y`, **Copy path** has no key.

**Model and mode.** **Model** shows the model that the agent reported
(`reportedModel`), or else the one that the adapter confirmed. If the two differ,
you also see **Confirmed**. **Session mode** shows the requested and applied mode if
Taube reports them, with `—` for an unknown value.

**Queue and time.** A queued session shows **Queued**, **Waiting** and, if Taube
recorded it, **Queue position**. Once it has a slot, you see when it **Started** and
how long it **Waited**. If it was stopped before it got a slot, you see the wait and
the finish time. Its start and duration stay empty, in the list too.

**Context and cost.** If the harness reports context usage, the first line shows
the percentage and the exact token counts, with a slim gauge if there is room. If
the adapter reports a cost, the same line shows the amount in its original unit.
Older records have no cost.

![Session details showing the timestamped conversation and tool group](https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/details.png)

### Repository delivery

A session can finish successfully although its result was never delivered. If
Taube reports repository details, check **Delivery**. It shows the status and mode,
such as `failed (push)` or `ready (host)`. **Updated** shows the last delivery
update.

- **Repository** shows the source (`local` or `URL`) and repository ID. `dirty source` means the source checkout had uncommitted changes.
- **Result ref** names the Git ref. **Pinned OID** identifies the pinned result commit and **Head OID** identifies the worktree’s HEAD.
- **Uncommitted** counts uncommitted changes. **Result** shows `Partial` for an incomplete result.
- **Delivery error** and **Dispatch error** show error codes. The monitor leaves out repository URLs and suggested repair commands, because they can contain private information.

## Read a transcript

Below the details you read the conversation as a timeline. It shows each message,
tool group, permission request, answer and change of model or effort in the order
of the journal, with the local time above it.

- **Your messages** start with `┃ ›`. A message with more than three displayed
  lines is shortened and shows how many lines are hidden.
- **Tool groups** start collapsed. Expand one to see the status, title, duration
  and time of each call. A running group shows the current call and how long it
  has been running.
- **Each finished turn** ends with its status and a divider.
- **Queued, discarded and unknown deliveries** follow after the turns.

To expand something, select it with ↑/↓ and press Enter.

A follow-up in a new run continues the same timeline. This works for runs with the
same ACP session ID and a resume link (`resumedFromSessionId`), even if the target
name changes. They keep their setup events. If you have scrolled up, the timeline
keeps your place when a follow-up starts.

If a line wraps between words, the monitor drops the spaces at the break. It keeps
the indentation after a real line break and the blank lines inside messages and
answers. Trailing blank lines don't count toward the three-line preview.

Older journals show the prompt and answer at the start time of the turn. If Taube
supplies the time, the header shows since when the current model and effort apply.
The timeline reads full turn snapshots and incremental updates. If a newer Taube
sends lifecycle events that the monitor doesn't know, it skips them and keeps
showing the rest.

### Navigate the timeline

| Key | Action |
| --- | --- |
| **Tab** / **Shift+Tab** | Jump to your next or previous message. After the last one, it starts again at the first, and the other way round |
| ↑/k and ↓/j | Select the previous or next expandable item |
| Page Up / Page Down, mouse wheel | Scroll |
| Home | Jump to the header |
| ⇧↓ or End | Jump to the latest event and follow it |
| `m` | Switch between formatted and plain text |
| Shift+Left / Shift+Right | Open the previous or next session in the filtered list, [group member](#member-sessions) or [agent step](terminal-monitor.md#sessions-in-workflows) |

When you open details, you start at the bottom, with the last item selected that
you can focus. In a workflow session, the prompt of its step is selected instead.
When you leave the details, expanded items collapse again.

At the first item, ↑/k scrolls up one line at a time until you reach the header. At
the last item, ↓/j scrolls down until you reach the bottom. The item at the edge
stays selected. If there is nothing to expand, these keys simply scroll.

While you read the end of a running answer, the view follows new text. Once you
scroll up, it keeps its place and shows a centered **⇧↓ latest** hint above the
bottom edge. Press ⇧↓ or End, or click the hint, to jump to the end and follow
again.

When the header has scrolled out of view, a line at the bottom shows the harness,
model, effort, status and context usage. A narrow terminal first drops the token
counts, then the gauge, then the status. The
[reply input](acting-on-sessions.md#reply-to-a-session) takes the place of this line
while it is open.

### Interrupted turns

An [interrupt](acting-on-sessions.md#interrupt-and-send) (Taube 0.7.0 and later)
cancels the running turn and starts a new message as the next turn of the same
run. The end of the cancelled turn, in a muted color, tells you what happened:

| End of the turn | Meaning |
| --- | --- |
| `↻ turn 1 cancelled by interrupt · redirected` | The run went on. The line below names who interrupted and when. `→ continued in turn 2` points to the next turn, whose time line reads `↻ redirects turn 1` |
| `■ turn 1 cancelled by interrupt · forced stop` | The turn ignored the interrupt, so Taube stopped the run. The discarded message follows. No turn continues it |
| `– interrupted` | The turn was interrupted without a recorded interrupt, for example by a stop or a lost runner |

**Edits that a cancelled turn already made stay in the working tree.**

The prompt and the partial output of a cancelled turn stay visible too. Output
longer than three lines starts collapsed. Other parts of the timeline show the
interrupt like this:

- Tool calls that were still open count as `cancelled by interrupt`.
- Discarded messages show their reason, `discarded · reason: interrupt` or
  `discarded · reason: forced_stop`.
- Permission requests that the interrupt cancelled show `cancelled (interrupt)`.
- **Interrupts** in the details counts the redirected and force-stopped turns.

Records and journals from older Taube versions have none of this. If two Taube
versions share one home, read journals written by Taube 0.7.0 with Taube 0.7.0 or
later.
