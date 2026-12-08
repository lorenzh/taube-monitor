---
title: Terminal monitor
description: Run the terminal monitor, browse sessions, read turns, change settings and export reports.
tags: [terminal, sessions, settings]
keywords: [install, demo, keyboard shortcuts, shortcuts, transcript, reply, interrupt, permissions, stop, themes, report, worktree, clipboard, groups]
---

# Terminal monitor

## Install and choose a scope

The [quick start](../README.md#quick-start) uses the published npm package.
You can also install it globally to run `taube-monitor` directly.

```sh
npm install --global @losoft/taube-monitor
```

With no arguments, the monitor shows all local dispatchers when both stdin and
stdout are terminals. If either stream is redirected, it reads stdin and prints
a [report](#export-a-report) at end of input. The legacy `--monitor` flag also
starts the live monitor in a terminal. Use `--mine` for sessions
owned by the calling dispatcher. Use `--dispatcher review` for a dispatcher
named `review`.

```sh
taube-monitor
taube-monitor --mine
taube-monitor --dispatcher review
```

To try the current GitHub version, use `--yes` to skip npm’s install prompt.
The `--demo` flag plays sample Markdown and JSON conversations in your terminal.

```sh
npx --yes github:lorenzh/taube-monitor --demo
```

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

Use `/` to search or use `f`, `h`, `d` and `a` to filter with the default
shortcuts. The status cycle includes `queued` and `worktree`.
The `worktree` filter shows sessions with a worktree, regardless of status.
Their **Target cwd** cells show `⑂` and the worktree name.
If your terminal font lacks `⑂`, start the monitor with `LC_ALL=C` to show `wt:`.
Search also matches the worktree name and branch.
The [shortcut table](#keyboard-shortcuts) lists the available filters.

A run with turns that were [interrupted](#interrupt-and-send) shows `↻` and
their number beside its status, such as `running ↻2`. The list shows only this
count; the [timeline](#interrupted-turns) shows who interrupted each turn, when,
and whether the run was redirected or force-stopped, with a link to the
replacement turn when there is one. The run keeps its own
status: a redirected run stays running, and the section totals count runs by
their final status only. In a narrow status column, the status symbol replaces
the word, such as `●↻2`. With `LC_ALL=C`, the monitor shows `~` instead of `↻`.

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
Press `w` to switch the view between all rows, only groups and only single
sessions. Search, status, harness, dispatcher and caller filters apply to the
members. A group shows when at least one member matches. Search also matches
the group name and member labels. Without groups, the list looks as before.
With `LC_ALL=C`, the monitor shows `||`, `v` and `>` instead of `∥`, `▾` and `▸`.

### Group details

Press Enter on a group row, or press `→` on an unfolded group. **Overview**
lists the members in dispatch order. Use `↑` and `↓` to select a row and
see its session, worktree, active tool and last message. Context usage is the
number of tokens currently in the context window. The tool count includes the
calls observed in the turn records. Missing values appear as `—`.
Options shows the requested and applied session modes when Taube records them.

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
Outside a group they step through the filtered session list.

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
position** if Taube recorded one. After admission,
they show the run's **Started** time and the time it **Waited** for a slot.

The **Model** field uses `reportedModel` if Taube recorded one. Otherwise, it uses
the model that the adapter confirmed. If those values differ, the details also
show **Confirmed**. If the harness reports context usage, the top of the
details shows the percentage and exact token counts. A slim gauge appears
alongside them when space permits.

![Session details showing the timestamped conversation and tool group](https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/details.png)

## Read a transcript

The timeline shows each message, selection change, permission request, tool group and answer in journal order, with its local time above it. One blank line separates blocks. Blank lines inside messages and answers are preserved. Trailing blank lines do not count toward the three-line preview. Your messages start with `┃ ›`. Messages longer than three displayed lines show a hidden-line count. Tool groups start collapsed. Expand one to see individual call statuses, titles, durations and times. A running group shows the current call and elapsed time.

Each finished turn ends with its status and a divider. Queued, discarded and unknown deliveries appear after the turns. Older journals show the prompt and answer at the turn start time. Runs with the same ACP session ID and a resume link (`resumedFromSessionId`) share one timeline and keep their setup events, even if the target name changes. The header shows when the current selection took effect if Taube supplies that time.

### Navigate the timeline

Press `m` to switch between formatted and plain text. Page Up, Page Down and the mouse wheel scroll the timeline. Leaving details resets expanded items. Shift+Left and Shift+Right show the previous or next session in the filtered list, or the previous or next [group member](#member-sessions).

Each time you open details, the timeline starts at the bottom with the last focusable item selected. Use ↑/k and ↓/j to select the previous or next expandable item. At the first item, ↑/k scrolls up one line per press until you reach the session header. At the last item, ↓/j scrolls down one line per press until you reach the bottom. The edge item stays selected. If there are no expandable items, these keys scroll one line per press. Home jumps straight to the header. Once the whole header scrolls out of view, a line above the bottom border shows the harness, model, effort, status and context usage. At narrower widths it drops token counts, the gauge and then status. While the [reply input](#reply-to-a-session) is open, it takes the place of this line.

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

## Keyboard shortcuts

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
| f / h / d / a | Cycle status, harness, dispatcher or caller filters in the list |
| / | Search IDs, alias, caller, dispatcher, harness, worktree name or branch, group name or member label |
| c | Clear the filters and the view in the list |
| y | Copy the worktree path from the session details |
| r | Reply to the session in details. Enter sends, Alt+Enter or Ctrl+O adds a line, Esc closes |
| i | [Interrupt and send](#interrupt-and-send) in the details of a running session |
| g | Open the group details of a member session (vim: o) |
| m | Toggle formatted and plain prompts and answers |
| Enter / Space | Open group or session details, or toggle the focused item |
| p or click an expandable item | Toggle a long message or tool group, or show a permission request |
| Tab / Shift+Tab | Jump to your next or previous message, wrapping at either end |
| ⇧← / ⇧→ | Select the previous or next Compare member, step through the members of a member session without wrapping, or step through the filtered session list |
| F2 | Open the settings dialog |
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

## Settings

Press F2 to open settings over the current view. Use Tab or click a tab to switch between **General** (preset, mouse control, theme and date/time format), **Columns**, and **Shortcuts**. Ctrl-S saves and applies changes, except while **Add key** or **Replace keys** waits for a key: then Ctrl+S becomes the new key. Esc cancels and returns to the previous view.

In **F2 → General → Date/time format**, choose **System default**, **English (US)**, **English (UK)** or **German**. The default is the system format, taken from `LC_ALL`, `LC_TIME` or `LANG`. You can also set `"dateTimeFormat"` in `monitor/config.json` to `system`, `en-US`, `en-GB` or `de-DE`. Times stay in your local time zone. A timestamp from an earlier day includes the date when it fits.

Press ? for keyboard help. Scroll the shortcut list with ↑/↓ or Page Up/Page Down. Esc returns to the same session and scroll position.

### Taube home

Set `LOSOFT_TAUBE_HOME` to choose the Taube home directory. If it is unset or blank, the monitor and plugin check the legacy `LOSOFT_TABE_HOME` variable, then fall back to `~/.taube`. The monitor and the plugin resolve relative paths from their working directories. Published Taube versions from 0.1.9 onward support custom homes. Other builds must report the configured path with `taube --print-home`. The monitor saves settings to `monitor/config.json` inside Taube home.

### Settings file

```json
{
  "preset": "vim",
  "mouseEnabled": true,
  "theme": "dark",
  "bindings": { "transcriptMode": ["m", "v"] },
  "columns": ["project", "caller", "harness", "alias", "session", "status", "duration", "directory"]
}
```

Enable **Caller** in **F2 → Columns** to show the caller host and conversation ID in the overview. Use **F2 → Shortcuts** to remap the caller filter (`callerFilter`). List columns in priority order. The monitor drops the rightmost columns when the terminal gets narrow. Omit `columns` for the automatic layout. The automatic layout includes **Model** and **Effort** when the terminal is wide enough. With groups in the list, the automatic layout shows **Name / member**, **Progress** and **Target cwd** instead. Add `progress` to a saved column list to show it there. A saved column list keeps its own selection, so add `model` and `effort` there if you want those columns. Pass `--preset default`, `--preset vim` or `--preset emacs` to override the saved preset for one run.

If there is no config in Taube home, the monitor reads the old `taube-monitor/config.json` or `flugbuch/config.json` under `XDG_CONFIG_HOME` (normally `~/.config`). Saving in F2 migrates your settings to Taube home.

### Themes

In **F2 → General → Theme**, press Enter or Space to preview the next palette. Ctrl-S saves the selection and Esc restores the previous one. The live monitor and demo both start with **dark** unless you have saved a theme. Choose **default** to use your terminal's colors and background. **light** and **dark** set both the text and the background. Projects and harnesses have matching colors in the table and session details. Your messages have a colored bar, and keyboard shortcuts are highlighted in gold in the light and dark themes. The monitor respects `NO_COLOR`.

To add a theme, create a JSON, YAML or YML file in the `themes/` directory inside Taube home (`~/.taube/themes/` by default). Reopen F2 to discover it. The filename without its extension is the name in the picker. Choose a unique name that starts with an ASCII letter or digit. The remaining characters can be ASCII letters, digits, underscores or hyphens. The three built-in names are reserved.

Save this example as `themes/lagoon.yaml` in Taube home.

```yaml
extends: dark
colors:
  accent: "#79dcc8"
  prompt: "#d8afff"
  running: "#79dcc8"
```

JSON uses the same fields. `extends` accepts a built-in name and defaults to `default`. The available colors are `background`, `foreground`, `muted`, `accent`, `project`, `harness`, `prompt`, `answer`, `shortcut`, `value` (settings values), `running`, `queued`, `completed`, `failed`, `interrupted` and `redirected` (interrupt markers and cancelled turns). Use a quoted `#RRGGBB` value for each override.

## Export a report

Report mode reads UTF-8 newline-delimited JSON, one watch event per line. A
`snapshot` replaces the list with its `sessions` array. A `status` event adds or
updates one `session` by ID. Each session needs nonblank strings for `id`,
`target` (the harness) and `status`. For example, this line records a running session.

```json
{"type":"status","session":{"id":"demo-run","target":"demo-agent","status":"running"}}
```

At end of input, `--json` prints an object with `total`, `counts` and `sessions`.
The session list is sorted by ID. Unfamiliar statuses appear in the list and
count toward the total. Only `running`, `completed`, `failed` and `interrupted`
have status counts.

The live monitor ignores Taube watch lines of unknown types; report mode rejects them.
For an unknown event type or malformed input, the report prints the line number
and exits with status 1.

Use `--dispatcher review` to capture a dispatcher named `review`. Use `--json`
for JSON output. The report uses Markdown by default and reads from a file
or standard input. You can omit `report` with a file, `--json` or piped input.
Use `taube-monitor --help` or `-h` for usage and `taube-monitor --version` for the installed version.

```sh
taube sessions watch --dispatcher review > review.local.ndjson
# Stop the watcher with Ctrl-C when you have the events you need.
taube-monitor report review.local.ndjson
taube-monitor report --json < review.local.ndjson
```
