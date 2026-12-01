# Taube Monitor

A terminal dashboard for local [Taube](https://github.com/lorenzh/taube) agent sessions. See which tasks are running, which dispatcher started them, and where each harness is working. Open a session to follow its conversation as new turns arrive.

![Taube Monitor showing sample agent sessions in the terminal](docs/monitor-demo.gif)

## Try it

Install [Bun](https://bun.sh/) 1.4.2 or newer, then launch the built-in offline demo to explore sample Markdown and JSON conversations.

```sh
npx @losoft/taube-monitor --demo
```

To monitor your own dispatches, put a Taube CLI with `sessions watch` on your PATH. Turn inspection also uses `taube sessions turns ID --watch`.

```sh
npm install --global @losoft/taube-monitor
taube-monitor                       # Sessions from all local dispatchers
taube-monitor --mine                # Sessions owned by the calling dispatcher
taube-monitor --dispatcher review   # A named dispatcher
```

To run the current GitHub version directly, use `npx --yes github:lorenzh/taube-monitor --demo`.

## Navigate

| Input | Action |
| --- | --- |
| ↑ / ↓ or j / k | Select a session or scroll through details |
| PageUp / PageDown | Move one page through filtered sessions, or scroll one page in details or help |
| Home / End | Select the first or last filtered session, or jump to the top or bottom of details or help |
| → or click a session | Open its details |
| ← or Esc | Return to the overview |
| f / h / d | Cycle the status, harness, or dispatcher filter |
| / | Search by Taube ID, ACP ID, alias, dispatcher, or harness |
| c | Clear the filters |
| m | Toggle formatted and plain prompts and answers |
| p or click a prompt marker | Expand or collapse that prompt (`p` acts on the focused turn) |
| Tab | Focus the next visible long prompt |
| F2 | Open the settings dialog |
| ? | Open keyboard help for the active shortcuts |
| q | Quit |

A page in the overview is the number of session rows visible in the selected group. Paging can cross between active and finished sessions.

The overview groups running and finished sessions. **ACP ID** identifies the session in its harness. **Alias** shows the optional name supplied with Taube’s `--request-id`. **Project** identifies the caller’s project and **Harness** identifies the target agent. Details show the full paths of the caller and target workspaces, plus the Taube ID used by `taube sessions` commands. Older records can show an unknown caller project. Times use your local time zone. Open a session for its full working directory, confirmed model and effort, and context usage when the harness reports it. Context usage appears at the top of the details, with the percentage and exact token counts. A slim gauge appears alongside them when space permits. Each numbered turn labels the prompt and answer. Prompts are indented, and answers use the full text width. Follow-up messages and their delivery state appear with the conversation. The mouse wheel scrolls the active view.

Long prompts start with four displayed lines. The marker below them counts the hidden lines at the current width and in the current text mode. The details header names the focused turn by number, and `›` marks its prompt when the marker is on screen. Use Tab to cycle between long prompts on the same screen. Page Up and Page Down reach prompts on other screens.

After expanding a prompt, page through its full text. While it has focus, press p or click the collapse hint in the details header to return to the preview, even from several pages down. Fold choices last until you leave the session details.

All three presets use p to toggle a prompt and Tab to focus the next one. If your config already assigns p, the monitor tries uppercase P for toggle. If it assigns Tab, the monitor tries n for focus. If a fallback is also taken, keyboard help shows that action as **Unbound**. Press ? to see the active shortcuts, or set `togglePrompt` and `nextPrompt` under **F2 → Shortcuts** or in `bindings`.

![Session details at 100 × 38, including context occupancy, the caller project, and distinct prompt and answer sections](https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/details.png)

## Settings

Press F2 to open settings over the current view. Use Tab or click a tab to switch between **General** (theme, mouse and keyboard preset), **Columns**, and **Shortcuts**. Ctrl-S saves and applies changes. Esc cancels and returns to the previous view.

Press ? for keyboard help. Scroll the shortcut list with ↑/↓ or Page Up/Page Down. Esc returns to the same session and scroll position.

Set `LOSOFT_TAUBE_HOME` to choose the Taube home directory. If it is unset or blank, the monitor uses the legacy `LOSOFT_TABE_HOME` value. If both are unset or blank, it uses `~/.taube`. The monitor resolves relative paths against its working directory and passes the absolute path under both names to the Taube CLI, so older CLI versions see the same sessions. It saves settings to `monitor/config.json` inside that directory.

```json
{
  "preset": "vim",
  "mouseEnabled": true,
  "theme": "dark",
  "bindings": { "transcriptMode": ["m", "v"] },
  "columns": ["project", "harness", "alias", "session", "status", "duration", "directory"]
}
```

List columns in priority order. The monitor drops the rightmost columns when the terminal gets narrow. Omit `columns` for the automatic layout. Pass `--preset default`, `--preset vim` or `--preset emacs` to override the saved preset for one run.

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

Taube Monitor grew out of the [Flugbuch demo](https://github.com/lorenzh/taube-test). It is distributed under the [MIT license](LICENSE).
