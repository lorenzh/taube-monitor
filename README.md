<p align="center">
  <img src="https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/logo.svg" alt="Taube dove logo" width="128">
</p>

# Taube Monitor

[![npm](https://img.shields.io/npm/v/@losoft/taube-monitor)](https://www.npmjs.com/package/@losoft/taube-monitor)
[![CI](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/lorenzh/taube-monitor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/lorenzh/taube-monitor)](LICENSE)

A terminal dashboard for local [Taube](https://github.com/lorenzh/taube) agent sessions. See which tasks are running, which dispatcher started them, and where each harness is working. Open a session to follow its conversation as new turns arrive.

![Taube Monitor showing sample agent sessions in the terminal](docs/monitor-demo.gif)

## Try it

Install [Bun](https://bun.sh/) 1.4.2 or newer, then launch the built-in offline demo to explore sample Markdown and JSON conversations.

```sh
npx @losoft/taube-monitor --demo
```

To monitor your own dispatches, run `npx @losoft/taube-monitor`. The monitor uses `taube` from your `PATH` when available. Otherwise it uses the Taube CLI installed with the monitor. That CLI requires Node.js 22.13 or newer.

```sh
npm install --global @losoft/taube-monitor
taube-monitor                       # Sessions from all local dispatchers
taube-monitor --mine                # Sessions owned by the calling dispatcher
taube-monitor --dispatcher review   # A named dispatcher
```

To run the current GitHub version directly, use `npx --yes github:lorenzh/taube-monitor --demo`.

## Claude Code plugin

The plugin adds a running/total count to the prompt hint in the Claude Code terminal and local Desktop Code tab. Open `/taube-sessions` to inspect sessions for the current Claude conversation. It requires a local Taube CLI on the Claude process's PATH with `sessions list` and `sessions turns`, a trusted workspace, and a Claude Code build with function-hook modules enabled. The mod uses the early-access API in Claude Code 2.1.334.

Once the plugin is on the repository's default branch, install it from the GitHub marketplace.

```sh
claude plugin marketplace add lorenzh/taube-monitor
claude plugin install taube-monitor@taube-monitor
```

Restart the local Code session after installation. To try a checkout directly, launch Claude from the repository root.

```sh
claude --plugin-dir ./plugins/taube-monitor
```

In the pane, click a session or press its number while the pane has focus. Details show the Taube ID, harness, status, working directory and confirmed model when available. Choose **Show turns** (`t`) to read the five newest turns, with previews of up to 300 prompt characters and 600 answer characters each. **Back to sessions** (`b`) clears the disclosure. Tab and Enter operate the pane buttons. Esc closes the focused pane.

The plugin uses the session ID from the Claude host. It passes `--caller-harness claude --caller-session-id ID` to both session list and turn reads. Each conversation sees its own records, even when conversations share a project or `TAUBE_DISPATCHER`.

A record without a caller can appear only if its dispatcher is exactly `claude:ID` for the current conversation. Records with an explicit unknown caller stay unknown. If Taube rejects the caller flags as unsupported, the pane shows **Legacy CLI** and uses only that exact dispatcher to read records without a caller. The pane reports read errors separately from an empty list. A missing Claude session ID makes the pane unavailable. The Taube home settings below also apply.

The plugin checks the current scope every four seconds, including while Claude is idle. After repeated failures, it backs off the affected read to at most 32 seconds between attempts. It keeps up to 32 sessions in Taube's newest-first order and counts all matching rows in a valid snapshot. Each Taube command has a two-second timeout. The reader rejects truncated output and JSON over 1,048,576 UTF-16 code units. A temporary read failure keeps the last successful data for the same conversation and Taube home, marks it stale and preserves your place. Changing scope or losing the caller identity clears the pane. A successful list removes pruned sessions. Only an explicit disclosure reads turn history. The slash command and hint carry no prompts or answers into the Claude conversation. The plugin runs Taube locally. It checks the CLI version before reading a custom Taube home.

## Navigate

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

While you read the end of a running answer, details follow new text. After you scroll up, the view keeps its place and shows a centered **⇧↓ latest** hint above the bottom edge. Press ⇧↓ or End, or click the hint, to jump to the end and follow again. The session header stays above the turns while at least ten rows remain for them. Shift with an arrow, page, Home or End key acts like the plain key unless you bind it in the settings.

The overview groups running and finished sessions. **ACP ID** identifies the session in its harness. **Alias** shows the optional name supplied with Taube’s `--request-id`. **Project** shows the recorded project root or the invocation directory if no root was recorded. **Harness** identifies the target agent. Details group **Session / run** (ACP session, Taube ID and alias), **Caller / dispatcher** (caller host, caller ID, caller source and dispatcher) and **Directories** (project, invocation cwd and target cwd). On a wide terminal, **Session / run** and **Caller / dispatcher** sit side by side. On a narrower terminal they stack. Missing caller and invocation data appear as unknown. Times use your local time zone. Open a session for its directories, model and effort, and context usage when the harness reports it. The **Model** field uses `reportedModel` when Taube recorded one, otherwise the confirmed model from the adapter selection. When those two differ, details also show **Confirmed model**. Context usage appears at the top of the details, with the percentage and exact token counts. A slim gauge appears alongside them when space permits. Each turn header reads `Message n`, followed by its status and local start time. Prompts are indented, and answers use the full text width under an **Answer** heading. Follow-up messages and their delivery state appear with the conversation. The mouse wheel scrolls the active view.

A resume or continuation adds its turns to the same conversation in the
terminal monitor. Linked runs within the selected scope share one row and a
single turn sequence. The row shows the latest run's status. An expanded turn
shows which Taube run recorded it when the conversation spans several runs.

To request a graceful stop, select a running session and press F3. If you are
reading an earlier turn, the dialog still shows the latest Taube run ID.
Press Enter to confirm or Esc to cancel. If the run changes while you confirm,
the monitor cancels the request. When Taube reports the final status, the
monitor shows it in the session list.

Stop requires a Taube CLI with `taube sessions stop` support. It is available
only in the live terminal monitor. Press q or Ctrl+C to quit the monitor and
leave Taube runs active.

A single turn always shows its full prompt and answer. When you open a conversation with several turns, the newest starts expanded. Each collapsed header shows `Message n`, its status, the local start time and a one-line prompt preview. A timestamp from an earlier day also includes the date. `▸` marks a collapsed turn, `▾` an expanded turn, and `›` the keyboard focus. You can open several turns at once.

Use Page Up, Page Down or the mouse wheel to read long turns. When a new turn arrives, it opens without moving your focus or closing the turn you are reading. Leaving details resets the disclosure choices.

All three presets support Enter, p and Tab. Under **F2 → Shortcuts**, use **Open details / toggle turn**, **Toggle turn** and **Next turn** to remap them. Existing `toggleDetails`, `togglePrompt` and `nextPrompt` config bindings still apply. If p or Tab is already assigned, the monitor tries P or n respectively. Keyboard help shows **Unbound** if the fallback is also taken.

![Session details at 100 × 38, including context occupancy, the caller project, and distinct prompt and answer sections](https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/details.png)

## Settings

Press F2 to open settings over the current view. Use Tab or click a tab to switch between **General** (preset, mouse control, theme and date/time format), **Columns**, and **Shortcuts**. Ctrl-S saves and applies changes. Esc cancels and returns to the previous view.

In **F2 → General → Date/time format**, choose **System default**, **English (US)**, **English (UK)** or **German**. The default is the system format, taken from `LC_ALL`, `LC_TIME` or `LANG`. You can also set `"dateTimeFormat"` in `monitor/config.json` to `system`, `en-US`, `en-GB` or `de-DE`. Times stay in your local time zone. A timestamp from an earlier day includes the date.

Press ? for keyboard help. Scroll the shortcut list with ↑/↓ or Page Up/Page Down. Esc returns to the same session and scroll position.

Set `LOSOFT_TAUBE_HOME` to choose the Taube home directory. The default is `~/.taube`. The monitor and the plugin resolve relative paths from their working directories. Published Taube versions from 0.1.9 onward support custom homes. Other builds must report the configured path with `taube --print-home`. The monitor saves settings to `monitor/config.json` inside Taube home.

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

For example, save this as `themes/lagoon.yaml`:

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

```sh
taube sessions watch --dispatcher review > review.local.ndjson
# Stop the watcher with Ctrl-C when you have the events you need.
taube-monitor report review.local.ndjson
taube-monitor report --json < review.local.ndjson
```

## Development

```sh
bun install --frozen-lockfile
bun --watch src/cli.ts --demo
bun run check
bun test
bun run demo
```

Run the Claude plugin checks separately with a Claude Code installation that supports function-hook modules.

```sh
claude plugin validate .claude-plugin/marketplace.json
claude plugin validate plugins/taube-monitor
claude plugin test plugins/taube-monitor
```

Taube Monitor grew out of the [Flugbuch demo](https://github.com/lorenzh/taube-test). It is distributed under the [MIT license](LICENSE).
