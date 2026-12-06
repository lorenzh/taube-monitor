---
title: Terminal monitor
description: Run the terminal monitor, browse sessions, read turns, change settings and export reports.
tags: [terminal, sessions, settings]
keywords: [install, demo, keyboard shortcuts, shortcuts, transcript, stop, themes, report]
---

# Terminal monitor

## Install and choose a scope

The [quick start](../README.md#quick-start) uses the published npm package.
You can also install it globally to run `taube-monitor` directly.

```sh
npm install --global @losoft/taube-monitor
```

With no flags, the monitor shows all local dispatchers. Use `--mine` for sessions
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

The overview groups running and finished sessions. **ACP ID** identifies the session
in its harness (the agent it runs in). **Alias** shows the optional name from Taube’s
`--request-id`. **Project** shows the recorded project root or the invocation
directory if Taube recorded no root. **Harness** names the target agent.

Use `/` to search or use `f`, `h`, `d` and `a` to filter with the default
shortcuts. The [shortcut table](#keyboard-shortcuts) lists the available filters.

## Session details

Details show the session’s directories, model and effort when available. They group
these fields as follows.

| Group | Fields |
| --- | --- |
| Session / run | ACP session, Taube ID and alias |
| Caller / dispatcher | Caller host, caller ID, caller source and dispatcher |
| Directories | Project, invocation directory and target working directory |

On a wide terminal, **Session / run** and **Caller / dispatcher** sit side by side.
On a narrower terminal they stack. Missing caller and invocation data appear as
unknown. Times use your local time zone.

The **Model** field uses `reportedModel` if Taube recorded one. Otherwise, it uses
the model that the adapter confirmed. If those values differ, the details also
show **Confirmed model**. If the harness reports context usage, the top of the
details shows the percentage and exact token counts. A slim gauge appears
alongside them when space permits.

![Session details at 100 × 38, including context occupancy, the caller project, and distinct prompt and answer sections](https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/details.png)

## Read a transcript

Each turn header shows its message number, status and local start time.
Prompts are indented. Answers use the full text width under an **Answer** heading.
Follow-up messages appear with their delivery state. Press `m` to switch between
formatted and plain text.

A resume or continuation adds its turns to the same conversation in the
terminal monitor. Linked runs within the selected scope share one row and a
single turn sequence. The row shows the latest run's status. An expanded turn
shows which Taube run recorded it when the conversation spans several runs.

A single turn always shows its full prompt and answer. When you open a conversation with several turns, the running turn starts expanded. If all turns are finished, the newest starts expanded. Each collapsed header shows `Message n`, its status, the local start time and a one-line prompt preview. A timestamp from an earlier day also includes the date. `▸` marks a collapsed turn, `▾` an expanded turn, and `›` the keyboard focus. You can open several turns at once.

Use Page Up, Page Down or the mouse wheel to read long turns. When a new turn arrives, it opens without moving your focus or closing the turn you are reading. Leaving details resets the disclosure choices.

While you read the end of a running answer, details follow new text. After you scroll up, the view keeps its place and shows a centered **⇧↓ latest** hint above the bottom edge. Press ⇧↓ or End, or click the hint, to jump to the end and follow again. The session header stays above the turns while at least ten rows remain for them.

## Stop a run

To request a graceful stop, select a running session and press F3. If you are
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
| ↑ / ↓ or k / j | Select the previous or next session or turn. Scroll by line in single-turn details |
| PageUp / PageDown | Move one page through filtered sessions, or scroll one page in details or help |
| Home / End or ⇧↑ / ⇧↓ | Select the first or last filtered session, or jump to the top or bottom of details or help |
| → or click a session | Open its details |
| ← or Esc | Return to the overview |
| f / h / d / a | Cycle the status, target harness, dispatcher, or caller conversation filter |
| / | Search by Taube ID, linked Taube run IDs, ACP ID, alias, caller, dispatcher, or target harness |
| c | Clear the filters |
| m | Toggle formatted and plain prompts and answers |
| Enter | Open session details, or toggle the focused turn in a multi-turn session |
| p or click a turn header | Toggle the focused or clicked turn |
| Tab | Focus the next turn, wrapping from last to first |
| ⇧← / ⇧→ | Show the previous or next session in the filtered list while details stay open |
| F2 | Open the settings dialog |
| F3 or click **F3 Stop** | Ask to stop the selected live run |
| ? | Open keyboard help for the active shortcuts |
| q | Quit |

A page in the overview is the number of session rows visible in the selected group. Paging can cross between active and finished sessions.

The mouse wheel scrolls the active view. Shift with an arrow, page, Home or End
key acts like the plain key unless you bind it in the settings.

All three presets support Enter, p and Tab. Under **F2 → Shortcuts**, use **Open details / toggle turn**, **Toggle turn** and **Next turn** to remap them. Existing `toggleDetails`, `togglePrompt` and `nextPrompt` config bindings still apply. If p or Tab is already assigned, the monitor tries P or n respectively. Keyboard help shows **Unbound** if the fallback is also taken.

## Settings

Press F2 to open settings over the current view. Use Tab or click a tab to switch between **General** (preset, mouse control, theme and date/time format), **Columns**, and **Shortcuts**. Ctrl-S saves and applies changes. Esc cancels and returns to the previous view.

In **F2 → General → Date/time format**, choose **System default**, **English (US)**, **English (UK)** or **German**. The default is the system format, taken from `LC_ALL`, `LC_TIME` or `LANG`. You can also set `"dateTimeFormat"` in `monitor/config.json` to `system`, `en-US`, `en-GB` or `de-DE`. Times stay in your local time zone. A timestamp from an earlier day includes the date.

Press ? for keyboard help. Scroll the shortcut list with ↑/↓ or Page Up/Page Down. Esc returns to the same session and scroll position.

### Taube home

Set `LOSOFT_TAUBE_HOME` to choose the Taube home directory. The default is `~/.taube`. The monitor and the plugin resolve relative paths from their working directories. Published Taube versions from 0.1.9 onward support custom homes. Other builds must report the configured path with `taube --print-home`. The monitor saves settings to `monitor/config.json` inside Taube home.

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

Enable **Caller** in **F2 → Columns** to show the caller host and conversation ID in the overview. Use **F2 → Shortcuts** to remap the caller filter (`callerFilter`). List columns in priority order. The monitor drops the rightmost columns when the terminal gets narrow. Omit `columns` for the automatic layout. The automatic layout includes **Model** and **Effort** when the terminal is wide enough. A saved column list keeps its own selection, so add `model` and `effort` there if you want those columns. Pass `--preset default`, `--preset vim` or `--preset emacs` to override the saved preset for one run.

If there is no config in Taube home, the monitor reads the old `taube-monitor/config.json` or `flugbuch/config.json` under `XDG_CONFIG_HOME` (normally `~/.config`). Saving in F2 migrates your settings to Taube home.

### Themes

In **F2 → General → Theme**, press Enter or Space to preview the next palette. Ctrl-S saves the selection and Esc restores the previous one. The live monitor and demo both start with **dark** unless you have saved a theme. Choose **default** to use your terminal's colors and background. **light** and **dark** set both the text and the background. Projects and harnesses have matching colors in the table and session details. Prompt and answer headings have separate colors, and keyboard shortcuts are highlighted in gold in the light and dark themes. The monitor respects `NO_COLOR`.

To add a theme, create a JSON, YAML or YML file in the `themes/` directory inside Taube home (`~/.taube/themes/` by default). Reopen F2 to discover it. The filename without its extension is the name in the picker. Use letters, digits, underscores or hyphens and choose a unique name. The three built-in names are reserved.

Save this example as `themes/lagoon.yaml` in Taube home.

```yaml
extends: dark
colors:
  accent: "#79dcc8"
  prompt: "#d8afff"
  running: "#79dcc8"
```

JSON uses the same fields. `extends` accepts a built-in name and defaults to `default`. The available colors are `background`, `foreground`, `muted`, `accent`, `project`, `harness`, `prompt`, `answer`, `shortcut`, `value` (settings values), `running`, `completed`, `failed` and `interrupted`. Use a quoted `#RRGGBB` value for each override.

## Export a report

Report mode consumes Taube watch events as newline-delimited JSON and prints a summary when the input ends. A snapshot replaces the session list. A status event updates one entry. The report contains session IDs, harnesses and observed statuses.

Use `--dispatcher review` to capture a dispatcher named `review`. Use `--json`
for JSON output. The report uses Markdown by default and reads from a file
or standard input.

```sh
taube sessions watch --dispatcher review > review.local.ndjson
# Stop the watcher with Ctrl-C when you have the events you need.
taube-monitor report review.local.ndjson
taube-monitor report --json < review.local.ndjson
```
