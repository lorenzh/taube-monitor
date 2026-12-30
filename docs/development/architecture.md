---
title: Architecture
description: How the monitor's modules are grouped, how data flows from Taube to the screen, what the Claude Code plugin does and what the design folders are for.
tags: [development, architecture, design]
keywords: [modules, data flow, sessions watch, sessions turns, taube binary, plugin hooks, design folders, mockups]
---

# Architecture

Use this page to find the module for a change. The
[development guide](README.md) explains how to run and test one.

Bun builds the ESM executable `dist/cli.js` from `src/cli.ts`. Consumers
run it with Node.js 22.13 or newer. Markdown, width handling and YAML
parsing are bundled. The Taube CLI stays installed as a separate package.
New modules go into folders of `src/`
(see [Code structure](code-structure.md)); older modules still sit directly in
`src/` and move into folders step by step.
The Claude Code plugin in `plugins/taube-monitor/` is separate code. It
imports nothing from `src/`; its one shared module is a copy (see
[Claude Code plugin](#claude-code-plugin)).

## Modules by concern

The monitor gets session data only from the `taube` command line. No module
reads Taube's session records from disk.

### Entry point and reports

| Module | Owns |
| --- | --- |
| `src/cli.ts` | Argument parsing, the help text, monitor exit diagnostics, the choice between monitor mode and report mode, and the Markdown and JSON report. |

### Reading the Taube streams

| Module | Owns |
| --- | --- |
| `src/hosts.ts` | Host discovery, scoped IDs, reconnects and host telemetry. The watch aggregate commits rows to the frame store before delivering snapshot notices and delta revisions. |
| `src/shared/lines.ts` | Splits byte streams on line feeds before UTF-8 decoding. |
| `src/shared/time-format.ts` | Formats durations for the list, the details, the timeline and the workflow journal. |
| `src/taube/workflow-watch.ts` | Runs the local list and detail watches, skips malformed lines and reaps each child before retrying. |
| `src/taube/workflows.ts` | Reads local workflow summaries and submits confirmed stops. |
| `src/state/workflows.ts` | Workflow projections and sample runs for the demo. |
| `src/state/workflow-detail.ts` | Stores execution paths, selection, folds and the active workflow view. |
| `src/state/workflow-sessions.ts` | Resolves sessions in execution order and attributes prompts to steps and schema corrections. |
| `src/state/workflow-demo.ts` | Creates sample rounds, spread elements and a nested workflow. |
| `src/taube/workflow-detail.ts` | Owns one scoped detail stream and loads bounded values on demand. |
| `src/taube/workflow-projection.ts` | Projects the public tree and journal replay into execution rows. |
| `src/view/workflow-page.ts` | Renders workflow headers, tabs, tree and selected step. |
| `src/state/workflow-journal.ts` | Indexes public events by step and tracks navigation and retry evidence. |
| `src/state/journal-demo.ts` | Supplies synthetic failed delivery and retry events. |
| `src/view/workflow-journal.ts` | Renders the visible window of the workflow journal. |
| `src/state/workflow-graph.ts` | Moves graph selection between steps, rounds and spread elements. |
| `src/view/workflow-graph.ts` | Lays out the selected round, nested workflows and vertical viewport. |
| `src/view/workflow-box.ts` | Draws step boxes, status marks and dependency edges. |
| `src/view/workflow-spread.ts` | Draws spread windows, status strips and joins. |
| `src/taube/source-frames.ts` | Source lifecycle notices and exact reads of committed rows, scoped by monitoring context, host, source lifetime and snapshot revision. |
| `src/events.ts` | The parser for `taube sessions watch` output: NDJSON lines, `snapshot` and `status` events, and the session map they update. Report mode and monitor mode share it. |
| `src/taube/values.ts` | The boundary for values of Taube's streams: the record guard, the five contract statuses, the watch event types and optional fields. A value it does not know comes back as `{ kind: "unknown", raw }`, never as an error. The monitor and the plugin share it ([why the plugin has a copy](#claude-code-plugin)). |
| `src/taube/repository-delivery.ts` | Projects repository provenance and delivery metadata from the watch stream for session details, excluding repository URLs and remediation commands. |
| `src/turns.ts` | Runs the sessions turns reader, parses snapshots and supplies demo transcripts. Combined transcripts preserve source-run and run-local turn identity alongside display numbering. |
| `src/taube/turn-deltas.ts` | Reconstructs snapshots from incremental turn records while preserving wire event indices. |
| `src/taube/unsupported-subcommand.ts` | Recognizes the diagnostic of a Taube CLI that predates `sessions stop` or `sessions turns`, shared by the stop request and the turns reader. |
| `src/taube-cli.ts` | Argument validation and prompt delivery on stdin. |
| `src/taube/resolve.ts` | PATH lookup, npm shim handling and immutable launch targets. |
| `src/taube/process.ts` | Async and sync execution of resolved targets, child streams, cancellation and timeouts. |
| `src/taube-home.ts` | The Taube home directory, the environment for Taube child processes and the check that the Taube build supports a custom home. |

The contract imports are type-only. Live consumers preserve unfamiliar status
strings and use defaults for missing optional fields. The live monitor skips
unrecognized watch event types, while report mode rejects them.

The detail reader only opens for a selection backed by a current committed
source frame. A stale or retired watch blocks new reads and leaves the last
readable details visible. Configured hosts keep their last listed rows
through an outage until a replacement snapshot arrives. Removing a host
clears its listed rows. The existing watch path uses host discovery for
remote hosts and starts locally even when discovery is unavailable. The
replacement remote transport depends on Taube #261 and its real-sshd checks.

#### Workflow watch recovery

Each workflow watch must receive a recognized v1 record before it retries.
This keeps older CLIs that reject the command from restarting repeatedly.
After a disconnect, the list keeps its rows until the next update. A running
detail view keeps its journal and ignores replayed event sequences. Both
watches retry after one second, doubling the delay up to 30 seconds. A watch
that lasts 30 seconds resets the delay. Closing a view cancels its pending
retry, and a finished run needs only one replay.

#### Workflow graph compatibility

The locked Taube 0.7.1-next.203 contract lacks workflow stream types. Before
signing off compatibility, exercise `workflow watch --id` against the released
Taube CLI on a live run and on a completed run reopened from the journal.
Check `kind`, `parent`, `children` and `status` for pending and skipped nodes
and nested workflows. Edges and conditional labels use `reads`, `when` and
`continues`. Loop frames need `until`, `max` and round events. Spread windows
use `itemCount` or `spread_started.total` for pending elements, `minOk` for the
join and the run's optional `concurrency` for the limit. The public item
descriptor provides a type and size. The graph never requests raw values to
infer filenames.

### Session state

| Module | Owns |
| --- | --- |
| `src/state/session.ts` | The watch and monitor session model, derived from `@losoft/taube/contract` with string values widened for other Taube versions. |
| `src/state/session-order.ts` | Run timing, finished-state classification and session list ordering. |
| `src/state/session-groups.ts` | Group identity, member ordering, summary projections, explicit resume trees and list entries. |
| `src/state/session-lineage.ts` | Linked ACP conversations and the selected run sequence for transcript readers. |
| `src/monitor.ts` | The monitor run. It projects a watch record into a `MonitorSession`, keeps the session map, starts and stops the watch process, routes keys and the mouse, schedules redraws and restores the terminal. It also holds the sample events of the demo. |
| `src/app/source-selection.ts` | Revalidates source notifications and delta revisions through exact row reads before selecting runs or admitting transcript reads. |
| `src/app/detail-position.ts` | Matches detail conversations, limits retained content to the selected path, and restores paused timeline positions. |

View state such as the selection, filters, folds and scroll offsets lives in
the dashboard object of `src/dashboard.ts`.

### Rendering

| Module | Owns |
| --- | --- |
| `src/dashboard.ts` | The session list, session details and the view state. `createDashboard` returns `render`, `key` and `mouse`. `render` returns one frame as a string. |
| `src/group-page.ts` | The group details page with its overview and compare views. |
| `src/view/markdown.ts` | Markdown tokens, terminal styles and grapheme-safe wrapping for the dashboard. |
| `src/timeline.ts` | The timeline of a transcript: messages, tool groups, permission blocks and their layout. |
| `src/session-presentation.ts` | Text for one session: durations, queue cells, worktree labels and detail rows. |
| `src/interrupt-display.ts` | Marks and lines for turns that an interrupt cancelled. |
| `src/json-presentation.ts` | Formatting of JSON answers and JSON code fences. |
| `src/timestamp-display.ts` | Date and time formats. |
| `src/terminal-chrome.ts` | Shared terminal text helpers: tones, cleaning of control characters, clipping, padding, wrapping, rules and the frame. |
| `src/themes.ts` | The built-in themes, theme files in Taube home and the renderer that maps tones to colours on the finished frame. |
| `src/dialog.ts` | Dialog placement, the overlay on a frame, the stop and interrupt confirmations and the read-only permission dialog. |
| `src/keyboard-help.ts` | Key labels and the shortcut help dialog. |

### Input

| Module | Owns |
| --- | --- |
| `src/monitor-input.ts` | Decoding of stdin bytes into key events and mouse events. |
| `src/reply-input.ts` | The multi-line draft of the reply input. |

`monitorKey` in `src/monitor.ts` turns a key event into an action through the
active bindings.

### Actions that call the Taube CLI

| Module | Owns | Taube command |
| --- | --- | --- |
| `src/session-reply.ts` | The reply flow: whether a reply can start, the request, the receipt and the state of the open input. | `taube dispatch --session ID --detach` |
| `src/session-interrupt.ts` | "Interrupt and send": who the monitor is, whether it may interrupt, the request and the confirmations. | `taube sessions send ID --interrupt`, `taube surfaces --caller` |
| `src/session-stop.ts` | The stop request for a run or a group and its confirmation. | `taube sessions stop ID` |

The demo passes no request function to these modules, so it starts no Taube
command.

### Settings

| Module | Owns |
| --- | --- |
| `src/monitor-config.ts` | Keyboard presets, bindings, column names, and reading and saving `monitor/config.json` in Taube home. |
| `src/settings-editor.ts` | The F2 settings dialog. |

## Data flow

1. `src/cli.ts` selects monitor mode and calls `runMonitor` in
   `src/monitor.ts`.
2. `runMonitor` starts `taube sessions watch` with `--all`, `--mine` or
   `--dispatcher ID` locally and for each connected remote host.
3. `readEvents` in `src/events.ts` parses each stdout line. A `snapshot`
   replaces that host’s session map. A `status` event adds or updates one session.
   The monitor skips other event types. Report mode rejects them.
4. `projectSession` in `src/monitor.ts` copies the fields the monitor shows
   from each record and strips terminal control characters from them.
5. Each event schedules a redraw. A timer schedules one every second.
6. A redraw calls `dashboard.render` with the sessions, the terminal size and
   the open transcript. The settings editor and the confirmations are laid
   over the frame. The theme renderer colours it, and the monitor writes it to
   stdout.
7. When session details are open, `createTurnReader` in `src/turns.ts` starts
   `taube sessions turns ID` for each run of the conversation. The last run
   gets `--watch`. Each stdout line is a full snapshot of the turns. A new
   snapshot replaces the transcript and schedules a redraw.
8. Group details use one turn reader per shown member (`createGroupReaders`).
9. Keys and mouse reports arrive through `src/monitor-input.ts`. The settings
   editor, the reply input or the dashboard handles them, in that order.

When the watch ends or sends an invalid line, the header shows it and the
actions that need a current status are disabled.

With `--demo`, `sampleEvents` in `src/monitor.ts` and `sampleTranscript` in
`src/turns.ts` replace both Taube streams.

## How the monitor finds Taube

`resolveTaube(env)` in `src/taube/resolve.ts` selects a launch target.

1. It resolves the `@losoft/taube` dependency of the monitor package.
2. It looks for `taube` in each `PATH` directory in order. It skips an entry
   that is the dependency's own CLI, so an `npx` shim does not win over the
   user's Taube.
3. If `PATH` has another `taube`, the monitor runs that one.
4. Otherwise it runs the dependency's CLI with `node`.
5. If the dependency is not installed, it uses `taube` from `PATH`.

The target freezes the origin, absolute executable and argument prefix.
Installed targets also identify the package manifest and JS entry. On
Windows the lookup honours PATH casing and PATHEXT. For npm, two-branch
Corepack shims and simple Node batch forwarders, the target records the
launcher and entry and invokes Node directly. Lookup skips unsupported
batch programs because a shell could reinterpret literal session data.
Execution never retries a failed launch with a different target.

On Unix the resolver pins Node for a standard `#!/usr/bin/env node`
launcher. It records both the launcher and its resolved entry. Other
executables may be symlinks, shebang scripts or wrappers.
The OS or launcher can choose another interpreter or CLI internally. Native
Windows executables can also redirect execution. The observed paths alone
cannot establish final identity or detect replacement at the same path.
Remote admission must treat opaque launchers accordingly.

`spawnResolvedTaube` and `spawnResolvedTaubeSync` prepend the fixed arguments
exactly once and never search again or retry another installation. Resolve
again explicitly to pick up a PATH or installation change.

`taubeCliEnv` in `src/taube-home.ts` sets `LOSOFT_TAUBE_HOME` for every child
process. With a home other than `~/.taube`, the monitor starts only when
`taube --version` reports 0.1.9 or later, or `taube --print-home` prints the
configured path. See [Taube home](../terminal-monitor.md#taube-home).

## Claude Code plugin

`.claude-plugin/marketplace.json` lists one plugin, `plugins/taube-monitor/`.
The plugin has hooks and no skills. `hooks/hooks.json` names one function-hook
module.

| File | Owns |
| --- | --- |
| `plugins/taube-monitor/hooks/register.tsx` | The hooks, the refresh timer and the pane. |
| `plugins/taube-monitor/hooks/reader.ts` | One-shot reads of `taube sessions list` and `taube sessions turns`, scoped to the Claude conversation. |
| `plugins/taube-monitor/hooks/taube-values.ts` | A byte-identical copy of `src/taube/values.ts`: the record guard and the parsers for statuses and optional fields that `reader.ts` uses. |
| `types/claude-code.d.ts` | The part of the host API that the plugin uses, declared for the TypeScript check. |

The plugin installs only its own directory, so `hooks/` cannot import `src/`,
and the package ships a compiled CLI. The plugin therefore keeps its own
copy of `src/taube/values.ts`. `test/taube/values.test.ts` compares both files
byte for byte and says which one to copy over which.
`test/taube/readers.test.ts` feeds the same unknown statuses and missing
optional fields to the monitor's and the plugin's readers.

`register.tsx` registers these hooks.

| Hook | What it does |
| --- | --- |
| `session.start` | Registers the `/taube-sessions` command and starts the refresh timer in an interactive terminal or on the desktop. |
| `session.attach`, `session.detach` | Start the timer when a desktop surface attaches and stop it when no terminal or desktop surface is left. |
| `session.load` | Clears the pane and reads again for the loaded conversation. |
| `session.end` | Clears the pane after a clear or a resume and waits for the next conversation. Any other reason stops the timer. |
| `command.run` | Opens the pane for `/taube-sessions`. |
| `ui.close` | Returns the pane to the session list. |
| `ui.render` for `PromptHint` | Adds the running and total counts to the prompt hint. |
| `ui.render` for `Pane` | Draws the session list, one session and its turn previews. |

The reader runs `taube` from the `PATH` of the Claude process. It does not use
the monitor's `src/taube-cli.ts` and has no bundled fallback. The
[plugin guide](../claude-code-plugin.md) describes the behaviour for users.

`bun test` covers `reader.ts` through `test/plugin-reader.test.ts` and
`test/pane-reader.test.ts`. `register.test.tsx` runs in Claude Code's own test
runtime, which CI runs through `claude plugin test`; `test/test-roots.test.ts`
guards the test root. See the [plugin checks](README.md#claude-code-plugin-checks).

## Design folders

`design/` holds one folder per planned feature:
[caller questions](design/caller-questions/README.md),
[groups](design/groups/README.md),
[workflows](design/workflows/README.md) and
[worktrees](design/worktrees/README.md).

A design folder contains:

- a `README.md` that lists the screens with their issues and maps glyphs to
  colour roles;
- for each screen a `.txt` file with the exact characters. It is the reference
  for layout, column widths and glyphs;
- for each screen a `.png` file with the same screen in colour.

All data in a design folder is synthetic.

The folders were added before the features. Feature issues such as #58, #68
and #89 link to their screens at a fixed commit. The repository has no written rule for when a
change needs a design folder. So far each folder covers a new page or new
screen elements that several issues share.

The screens are mockups. They are not output of the monitor, and the
repository contains no script that produces the `.txt` or `.png` files.
