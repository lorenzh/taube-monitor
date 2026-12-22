---
title: Troubleshooting
description: Messages of the terminal monitor with their cause and remedy, and the Taube version each feature needs.
tags: [terminal, troubleshooting, versions]
keywords: [troubleshooting, error, no taube found, incompatible Taube CLI, empty list, no sessions, NO_COLOR, mouse, colours, Taube version, minimum version]
---

# Troubleshooting

Each entry gives the message as the monitor prints it, the cause and the remedy.

## No Taube CLI found

| Message | Cause | Remedy |
| --- | --- | --- |
| `Unable to start Taube watch. Check that taube is installed.` | The monitor could not start the Taube CLI. It uses `taube` on your PATH. Otherwise it uses the included Taube CLI, which needs Node.js 22.13 or newer | Install [Taube](https://github.com/lorenzh/taube#install-in-your-agent) so that `taube` is on your PATH, or install Node.js 22.13 or newer |
| `Unable to start Taube.` | A reply or **Interrupt and send** could not start the Taube CLI | The same as above. The input keeps your text |

The published monitor needs Node.js 22.13 or newer on your PATH. The demo (`--demo`) needs no Taube setup.

On Windows, the monitor can follow npm and Corepack-style Node shims.
It skips other batch launchers during lookup and checks the remaining
PATH entries before using the installed dependency. If the wrong version
runs, check `where.exe taube` and put a supported shim or native executable
first. A selected CLI that fails to launch produces a watch startup error.

## Incompatible Taube version

| Message | Cause | Remedy |
| --- | --- | --- |
| `Incompatible Taube CLI. Reading this journal requires Taube 0.5.0 or later.` | The Taube CLI that the monitor uses is too old to read the turn journal of the session | Upgrade the `taube` on your PATH to Taube 0.5.0 or later |
| `Installed Taube does not support sessions turns.` | The Taube CLI has no `taube sessions turns` command | Upgrade the `taube` on your PATH |
| `Taube could not verify the configured home. Use Taube 0.1.9 or later or a build with --print-home.` | `LOSOFT_TAUBE_HOME` names a custom [Taube home](settings.md#taube-home), and the Taube CLI does not report that it supports one | Use Taube 0.1.9 or later, or a build that reports the path with `taube --print-home`. Or unset `LOSOFT_TAUBE_HOME` to use `~/.taube` |
| `Nothing was sent: this Taube CLI has no --interrupt. Use Taube 0.7.0 or later.` | [Interrupt and send](acting-on-sessions.md#interrupt-and-send) ran `taube sessions send --interrupt`, and the Taube CLI does not know the flag | Upgrade to Taube 0.7.0 or later. The input keeps your text |
| `This Taube CLI does not support session stop.` | F3 needs a Taube CLI with `taube sessions stop` | Upgrade the `taube` on your PATH |

If `taube` is on your PATH, the monitor uses it, also when it is older than the included Taube CLI. See [which Taube version each feature needs](#which-taube-version-each-feature-needs).

## No sessions shown

| Message | Cause | Remedy |
| --- | --- | --- |
| `No active sessions` and `No finished sessions` | No Taube session matches the scope yet. `--mine` shows only sessions owned by the calling dispatcher, and `--dispatcher ID` shows one dispatcher | Start `taube-monitor` with no scope flag to show all dispatchers across the connected hosts. Check that `LOSOFT_TAUBE_HOME` names the [Taube home](settings.md#taube-home) that your agents use |
| `No matching sessions` | A search, a filter or the view hides all sessions of the section | Press `c` in the list to clear the filters and the view |
| `Taube watch ended` | The source watch exited. Its last rows stay visible and its mutations are disabled until a fresh snapshot arrives | The monitor reconnects automatically. Open the host overview with Alt+o to check reachability, compatibility and watch freshness |
| `Monitor requires a terminal on stdin and stdout.` | A monitor flag such as `--mine`, `--dispatcher` or `--demo` was used while stdin or stdout was redirected | Run the monitor in a terminal. With redirected streams, use [report mode](reports.md) |

## Workflows

[Workflow runs](terminal-monitor.md#workflow-runs-in-the-list) are local and optional.
If the list shows only sessions and groups, press `c` to clear filters and check
that the local Taube CLI supports `taube workflow watch`. Older CLIs without
this command keep the usual session and group views.

If the workflow list or a running workflow’s details stop updating after
receiving data, the monitor keeps the last view and retries automatically.
The session list continues to update independently.

| Symptom | What to check |
| --- | --- |
| `Workflow stream unavailable` | Details need `taube workflow watch --id RUN` and an available journal for that run |
| `Value unavailable` | Previews need `taube workflow status RUN --values` and a recorded value for the selected transform, loop or spread |
| `Value response too large` | The response for the whole run exceeds the 4 MiB preview limit |

## Colours, symbols and mouse

| Symptom | Cause | Remedy |
| --- | --- | --- |
| The monitor shows no colours | `NO_COLOR` is set. The monitor respects it | Unset `NO_COLOR` |
| The colours do not suit the terminal background | The monitor starts with the **dark** theme unless you saved one | Choose **default** in **F2 → General → Theme** to use your terminal's colors and background. See [Themes](settings.md#themes) |
| `⑂`, `∥`, `↻` or `⚑` show as boxes | The terminal font lacks these symbols | Start the monitor with `LC_ALL=C`. It then shows `wt:`, `\|\|`, `~` and `!perm` |
| Clicks and the mouse wheel do nothing | The terminal does not report mouse events, or mouse control is off | Use the [keyboard shortcuts](keyboard-shortcuts.md). Change **Mouse control** in **F2 → General**, or set `"mouseEnabled"` in the [settings file](settings.md#settings-file) |
| `y` copies nothing | The terminal does not support clipboard writes through OSC 52 | Use a terminal with OSC 52 support, or read the path in **Target cwd** |

## Actions that are unavailable

| Message | Cause | Remedy |
| --- | --- | --- |
| `Interrupt unavailable · set TAUBE_DISPATCHER to identify yourself` | The monitor runs in a plain terminal and has no dispatcher identity | Start it with an identity, such as `TAUBE_DISPATCHER=review taube-monitor`. See [Interrupt and send](acting-on-sessions.md#interrupt-and-send) |
| `Not sent: another interrupt is already pending.` | An earlier interrupt of the run has not finished | Wait for it, then send again. The input keeps your text |
| `Not sent: this run does not support interrupt.` | The run cannot be interrupted | [Reply](acting-on-sessions.md#reply-to-a-session) to queue a follow-up instead |
| `Delivery unknown: check the timeline before you send again.` | The monitor could not read the result of the interrupt | Check the timeline before you send again |
| Help shows **Unbound** for an action | A key that you bound already uses the preset key of the action | Assign a key in **F2 → Shortcuts**. See [Keyboard shortcuts](keyboard-shortcuts.md) |

## Settings and report input

| Message | Cause | Remedy |
| --- | --- | --- |
| `Malformed JSON in monitor config.json.` | `monitor/config.json` in Taube home is not valid JSON | Fix the file. See the [settings file](settings.md#settings-file) for an example |
| `Monitor config contains an unknown property.` | The settings file has a property that the monitor does not know | Remove the property |
| `Invalid input on line 4.` | Report mode read a line that is no valid watch event, here line 4. Report mode also rejects unknown event types | Fix or remove the line. See [Export a report](reports.md) |

## Which Taube version each feature needs

The monitor uses the `taube` on your PATH, or else the included Taube CLI.

| Feature | Taube version |
| --- | --- |
| A custom [Taube home](settings.md#taube-home) (`LOSOFT_TAUBE_HOME`) | 0.1.9 or later, or a build with `taube --print-home` |
| Reading a turn journal for which an older CLI reports `Incompatible Taube CLI` | 0.5.0 or later |
| [Groups](reading-sessions.md#groups) | 0.6.0 or later |
| [Interrupt and send](acting-on-sessions.md#interrupt-and-send) and [interrupted turns](reading-sessions.md#interrupted-turns) | 0.7.0 or later |
| Reading journals that Taube 0.7.0 wrote | 0.7.0 or later |
| [Transcripts](reading-sessions.md#read-a-transcript) | A Taube CLI with `taube sessions turns`. No version is stated |
| [Stop a run](acting-on-sessions.md#stop-a-run) | A Taube CLI with `taube sessions stop`. No version is stated |
| Remote hosts | A CLI with `taube hosts --connected --json` discovery and `capabilities.generationBoundSessions: true`, and a remote host compatible with protocol 1 |
| [Local workflows](#workflows) | A CLI with `taube workflow watch` for the list, `--id RUN` for details, `taube workflow status RUN --values` for previews and `taube workflow stop RUN` to stop a run |
