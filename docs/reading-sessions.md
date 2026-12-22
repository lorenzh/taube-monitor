---
title: Read sessions
description: Browse the session list, compare group members and read session details and transcripts.
tags: [terminal, sessions, transcript]
keywords: [session list, groups, group details, worktree, session details, transcript, timeline, interrupted turns, clipboard]
---

# Read sessions

## Session list

The overview separates active and finished sessions. Queued sessions show
`◌ WAIT` under **Active sessions**, oldest queued first. Their **Started** cell
is empty and **Duration** shows the time spent waiting. If Taube reports a
queue position, the cell adds it when it fits, such as `◌ WAIT #1`. Once a queued session
starts, **Duration** measures run time. Sessions with an unfamiliar status
also appear under **Active sessions**. **ACP ID** identifies the session
in its harness (the agent it runs in). **Alias** shows the optional name from Taube’s
`--request-id`. **Project** shows the recorded project root or the invocation
directory if Taube recorded no root. **Harness** names the target agent.

After five minutes since the last activity reported by Taube, a running
session's **Status** shows `quiet 7m` (or `q7m` or `q` in a narrow cell).
The mark updates with the display clock and clears when Taube reports recent
activity. It applies to individual running sessions with a valid activity
timestamp, excluding sessions waiting for permission. Older Taube records
without that timestamp have no mark. Remote clock skew can affect the duration.
The monitor ignores timestamps in the future.

Use `/` to search or use `f`, `h`, `d` and `a` to filter with the default
shortcuts. The status cycle includes `queued` and `worktree`.
The `worktree` filter shows sessions with a worktree, regardless of status.
Their **Target cwd** cells show `⑂` and the worktree name.
If your terminal font lacks `⑂`, start the monitor with `LC_ALL=C` to show `wt:`.
Search also matches the worktree name and branch.
The [shortcut table](keyboard-shortcuts.md) lists the available filters.

A run with turns that were [interrupted](acting-on-sessions.md#interrupt-and-send) shows `↻` and
their number beside its status, such as `running ↻2`. The list shows only this
count; the [timeline](#interrupted-turns) shows who interrupted each turn, when,
and whether the run was redirected or force-stopped, with a link to the
replacement turn when there is one. The run keeps its own
status: a redirected run stays running, and the section totals count runs by
their final status only. In a narrow status column, the status symbol replaces
the word, such as `●↻2`. With `LC_ALL=C`, the monitor shows `~` instead of `↻`.

### Sessions across hosts

The session list combines the local watch and one watch per open Taube connection. The same dispatcher scope
applies across the hosts. Use the **Host** column to see where a session runs.
If you use a custom column list, [add Host in Settings](settings.md#settings-file).

Press **Alt+h** to cycle the host filter. Press **Alt+o** to compare hosts before starting a job. Check free slots alongside load per core and free memory in bytes. **Unbounded** means the slot pool has no limit. **Unknown** means the host did not report a measurement.

Session and group IDs can repeat across hosts. Session rows stay separate by
host. Groups also stay separate by dispatcher. A linked timeline follows resume links between runs with the same ACP session ID on that host. If a watch
disconnects, its last rows stay visible while the other hosts keep updating.
A stale row no longer counts as live. Press **Alt+o** for the recovery command,
for example `taube hosts connect berry`. Run it in your own terminal. The
monitor never opens SSH connections or prompts for credentials. The details
show **Origin** when Taube reports the initiating hostname.

Every 15 seconds the monitor checks `taube hosts --connected --json`.
Remote watches and actions use `--connected-only` and the observed
`--master-generation`. If Taube lacks this capability, only local sessions
are available. A broken stream retries after a delay of 1 to 30 seconds,
a fresh connection check and a new snapshot.

An active watch prevents the shared SSH connection from timing out while
idle. Close the monitor before running `taube hosts disconnect NAME` or
the command can wait for the watch. Using `--force` also interrupts other
users of that connection. When the socket disappears from the inventory,
the monitor stops its watch. See
[Keyboard shortcuts](keyboard-shortcuts.md).

### Groups

A group dispatch sends one brief to several targets (`taube dispatch --group`).
Taube 0.6.0 and later mark each member's session with its group. The list shows
the group as one row marked `∥`, with its members indented below it. The monitor
treats a group as one group if the host, dispatcher and group name match. So
groups with the same name from two dispatchers stay apart.

| Row | Name / member | Harness | Progress | Target cwd |
| --- | --- | --- | --- | --- |
| Group | `▾ ∥` or `▸ ∥` and the group name | Number of agents | Completed, failed and interrupted members, such as `1/4 done · 1 failed` | Shared working directory |
| Member | The member's label, such as `codex` or `claude-2` | Member harness | Model and effort | Member worktree, `⑂` and its name |

The group row shows a combined status. It is running while a member runs and
queued while a member waits. A member that waits for a slot shows `◌ WAIT`
without a start time. The group finishes when all members finished. Members
appear in the order of the dispatch. A resumed member stays one row.

Press `→` to unfold a group and `←` to fold it. On a member row, `←` selects
the group. Press `→` or Enter on a member to open its session details.
Running and queued groups start unfolded and finished groups start folded.
A folded group counts as one row. In the section heading, a group counts once
in the totals, also when it is unfolded. The vim preset uses `h` and `l` the same way.

With [workflow runs](terminal-monitor.md#workflow-runs-in-the-list) in the list,
`w` cycles through all rows, workflows, sessions outside workflows, groups and
single sessions. Without workflow runs, it skips the two workflow views.
Use Alt+w to filter by workflow name.

Search, status, harness, dispatcher and caller filters apply to the
members. A group shows when at least one member matches. Search also matches
the group name and member labels.
With `LC_ALL=C`, the monitor shows `||`, `v` and `>` instead of `∥`, `▾` and `▸`.

### Group details

Press Enter on a group row, or press `→` on an unfolded group. **Overview**
lists the members in dispatch order. Use `↑` and `↓` to select a row and
see its session, worktree, active tool and last message. Context usage is the
number of tokens currently in the context window. The tool count includes the
calls observed in the turn records. Missing values appear as `—`.
Options shows the requested and applied session modes when Taube records them.
Overview totals adapter-reported costs by unit across all group members,
including members outside the visible rows. Each member contributes its
current run once. Totals are marked partial when some members lack a report.

Press `t` for **Compare**. Each started member has a column with its last
answer. Use Shift+Left and Shift+Right to select a column and the up and down
arrows to scroll its answer. At 78 columns, tabs share one column. Queued
members appear in the section heading until they start. Live turn readers
follow the selected Overview preview or visible running Compare columns.

Enter opens the selected session. Press `←` to return to the same member
and view, then `←` again to return to the list. All presets bind `switchView`
to `t`. If another action already uses `t`, assign a key in **F2 → Shortcuts**.

### Member sessions

The session details of a group member show where the session belongs. The
section title is a breadcrumb such as `Group cmp-parser › claude › Session
details`. On a narrow terminal the breadcrumb first drops the mode badge, then
shortens to `Group cmp-parser › claude` and `cmp-parser › claude`, and only
then falls back to `Session details`. **Session / run** adds the group and the member position, such as
`cmp-parser · member 2 of 4`. A member with a worktree also shows the worktree
path and its branch below the session block, such as
`.worktrees/cmp-parser.claude on taube/cmp-parser.claude`. The path is
relative to the project. A worktree outside the project shows its full path.
**Worktree** below keeps the branch start and the changes. The first prompt is the brief that all
members received. Its time line ends with `· group brief`. A session without a
group looks as before.

In a member session, Shift+Left and Shift+Right open the previous or next
member in dispatch order, also a member that a list filter hides. They stop
at the first and last member. The list keeps its filters when you return.
Details of a hidden member stay open while the member is in the watch
snapshot, even when no row matches the filters any more.
In [workflow sessions](terminal-monitor.md#sessions-in-workflows) they move
between agent steps. Otherwise they step through the filtered session list.

Opened from group details, the key line reads `← back to cmp-parser`, and `←`
returns to the group details in the same view with the stepped-to member
selected. A queued member has no Compare column, so Compare marks it in
brackets in its member bar, such as `[claude-2] queued`. When the queued
names do not fit, the selected name stays whole and the others that do not
fit count as `+N more`. Opened from the list, `←` returns to the list. Press `g` to open the
group details of the member session from either place. The vim preset uses
`o`, because `g` jumps to the first line there. If another action already uses
the preset's key, **Open group** (`openGroup`) starts unbound. Assign a key in
**F2 → Shortcuts**.

In a live group, press F3 and confirm with Enter to stop its active members.
The monitor refreshes the group and requests a stop for each current running
or queued run using its recorded dispatcher. The page shows failures by
member. F3 requires a recorded dispatcher for the group and each active member.

## Session details

Details show the session’s directories, model and effort when available. They group
these fields as follows.

| Group | Fields |
| --- | --- |
| Session / run | ACP session, Taube ID and alias |
| Caller / dispatcher | Caller host, caller ID, caller source and dispatcher |
| Directories | Project, invocation directory and target working directory |
| Worktree | Branch, starting commit and ref, changes and worktree state |
| [Repository delivery](#repository-delivery) | Repository source, result and delivery status |

On a wide terminal, **Session / run** and **Caller / dispatcher** sit side by side.
On a narrower terminal they stack. Missing caller and invocation data appear as
unknown. Times use your local time zone.

For worktree sessions, **Target cwd** shows the full worktree path.
**Worktree** shows the branch and its starting point. After the run ends, it
shows `not merged` if Taube reports that state. It shows `removed` if the
worktree is gone. **Changes** updates from Taube's watch stream as the run
progresses. It shows `—` before Taube reports a sample.
**Started with uncommitted changes** means the original checkout had
uncommitted changes that the worktree did not inherit.

Press `y` in the details to copy the worktree path through OSC 52.
Your terminal must support clipboard writes through OSC 52.
Change **Copy path** under **F2 → Shortcuts** in any preset.
If another action already uses `y`, **Copy path** starts unbound.

If Taube reports session modes, **Session mode** shows the requested and applied
values. An unknown value appears as `—`.

For queued sessions, details show **Queued** and **Waiting**, and **Queue
position** if Taube recorded one. After admission, they show the run's
**Started** time and the time it **Waited** for a slot. A session stopped before
admission shows its queue wait and finish time in the details. Its run start and
duration stay blank in both the list and details.

The **Model** field uses `reportedModel` if Taube recorded one. Otherwise, it uses
the model that the adapter confirmed. If those values differ, the details also
show **Confirmed**. If the harness reports context usage, the top of the
details shows the percentage and exact token counts. A slim gauge appears
alongside them when space permits.
When the adapter reports a cost, the context line also shows the amount and
its original unit. Older records without a cost report have no cost display.

![Session details showing the timestamped conversation and tool group](https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/details.png)

### Repository delivery

A session can finish successfully even if delivery fails. When Taube reports
repository details, check **Delivery** for the status and mode, such as
`failed (push)` or `ready (host)`. **Updated** shows the last delivery update.

- **Repository** shows the source (`local` or `URL`) and repository ID. `dirty source` means the source checkout had uncommitted changes.
- **Result ref** names the Git ref. **Pinned OID** identifies the pinned result commit and **Head OID** identifies the worktree’s HEAD.
- **Uncommitted** counts uncommitted changes. **Result** shows `Partial` for an incomplete result.
- **Delivery error** and **Dispatch error** show error codes. The monitor omits repository URLs and suggested repair commands, which can contain private information.

## Read a transcript

The timeline shows each message, selection change, permission request, tool group and answer in journal order, with its local time above it. One blank line separates blocks. Blank lines inside messages and answers are preserved. Trailing blank lines do not count toward the three-line preview. Your messages start with `┃ ›`. Messages longer than three displayed lines show a hidden-line count. Tool groups start collapsed. Expand one to see individual call statuses, titles, durations and times. A running group shows the current call and elapsed time.

When text wraps between words, the monitor drops the spaces at the break. It keeps indentation after an explicit line break.

The timeline accepts full turn snapshots and incremental updates. It skips unfamiliar lifecycle events from newer Taube versions and continues to show supported events as they arrive.

Each finished turn ends with its status and a divider. Queued, discarded and unknown deliveries appear after the turns. Older journals show the prompt and answer at the turn start time. The header shows when the current selection took effect if Taube supplies that time.

Runs with the same ACP session ID and a resume link (`resumedFromSessionId`) share one timeline and keep their setup events, even if the target name changes. If you scroll up, the timeline keeps your place when a linked follow-up starts.

### Navigate the timeline

Press **Tab** to jump to your next message or **Shift+Tab** to revisit the previous one. From the last message, Tab returns to the first. Shift+Tab wraps in the opposite direction.

Press `m` to switch between formatted and plain text. Page Up, Page Down and the mouse wheel scroll the timeline. Leaving details resets expanded items. Shift+Left and Shift+Right show the previous or next session in the filtered list, [group member](#member-sessions) or [agent step](terminal-monitor.md#sessions-in-workflows).

Each time you open details, the timeline starts at the bottom with the last focusable item selected. Use ↑/k and ↓/j to select the previous or next expandable item. At the first item, ↑/k scrolls up one line per press until you reach the session header. At the last item, ↓/j scrolls down one line per press until you reach the bottom. The edge item stays selected. If there are no expandable items, these keys scroll one line per press. Home jumps straight to the header. Once the last informative header row scrolls out of view, a line above the bottom border shows the harness, model, effort, status and context usage. At narrower widths it drops token counts, the gauge and then status. While the [reply input](acting-on-sessions.md#reply-to-a-session) is open, it takes the place of this line.

While you read the end of a running answer, details follow new text. After you scroll up, the view keeps its place and shows a centered **⇧↓ latest** hint above the bottom edge. Press ⇧↓ or End, or click the hint, to jump to the end and follow again.

### Interrupted turns

`taube sessions send --interrupt` (Taube 0.7.0 and later) cancels the running
turn and starts a new message as the next turn of the same run. The timeline
ends such a turn in a muted color:

| End of the turn | Meaning |
| --- | --- |
| `↻ turn 1 cancelled by interrupt · redirected` | The run went on. The line below names who interrupted and when. `→ continued in turn 2` links the next turn, whose time line reads `↻ redirects turn 1` |
| `■ turn 1 cancelled by interrupt · forced stop` | The turn ignored the interrupt, so Taube stopped the run. The discarded message follows. No turn continues it |
| `– interrupted` | The turn was interrupted without a recorded interrupt, for example by a stop or a lost runner |

The prompt and the partial output of a cancelled turn stay. Output longer than
three lines starts collapsed. Open tool calls of the turn count as
`cancelled by interrupt`. Discarded messages show their reason,
`discarded · reason: interrupt` or `discarded · reason: forced_stop`.
Permission requests that the interrupt cancelled show
`cancelled (interrupt)`. The details of the run add **Interrupts** with the
number of redirected and force-stopped turns. Records and journals from older
Taube versions have none of these fields and look as before.

Edits that a cancelled turn already made stay in the working tree. If two Taube
versions share one home, read journals written by Taube 0.7.0 with Taube 0.7.0
or later.
