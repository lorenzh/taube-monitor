# Taube Monitor

A terminal dashboard for local [Taube](https://github.com/lorenzh/taube) agent sessions. See which tasks are running, which dispatcher started them, and where each harness is working. Open a session to follow its conversation as new turns arrive.

![Taube Monitor offline demo at 112 × 16, showing two active sessions and one completed session](https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/overview.png)

## Try it

Install [Bun](https://bun.sh/) 1.4.2 or newer. The demo runs offline with synthetic sessions and includes sample Markdown and JSON conversations.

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
| → or click a session | Open its details |
| ← or Esc | Return to the overview |
| f / h / d | Cycle the status, harness, or dispatcher filter |
| / | Search by Taube ID, ACP ID, alias, dispatcher, or harness |
| c | Clear the filters |
| m | Toggle formatted and plain prompts and answers |
| F2 | Configure the monitor |
| ? | Show the active shortcuts |
| q | Quit |

The overview groups running and finished sessions. **ACP ID** identifies the session in its harness. **Alias** shows the optional name supplied with Taube’s `--request-id`. **Project** identifies the caller’s project and **Harness** identifies the target agent. Details show the full paths of the caller and target workspaces, plus the Taube ID used by `taube sessions` commands. Older records can show an unknown caller project. Times use your local time zone. Open a session for its full working directory, confirmed model and effort, and context usage when the harness reports it. The context meter shows occupied tokens as a share of the reported capacity. Each numbered turn separates the prompt and answer with labeled dividers and distinct guides alongside the text. Follow-up messages and their delivery state appear with the conversation. The mouse wheel scrolls the active view.

![Session details at 100 × 38, including context occupancy, the caller project, and distinct prompt and answer sections](https://raw.githubusercontent.com/lorenzh/taube-monitor/main/docs/details.png)

## Settings

Press F2 to choose a keyboard preset, change shortcuts, or show, hide and reorder columns. Ctrl-S saves the draft and applies it immediately. Esc discards it. You can also edit `~/.config/taube-monitor/config.json` or the corresponding file under an absolute `XDG_CONFIG_HOME`.

```json
{
  "preset": "vim",
  "bindings": { "transcriptMode": ["m", "v"] },
  "columns": ["project", "harness", "alias", "session", "status", "duration", "directory"]
}
```

List columns in priority order. The monitor drops the rightmost columns when the terminal gets narrow. Omit `columns` for the automatic layout. Pass `--preset default`, `--preset vim` or `--preset emacs` to override the saved preset for one run.

Users of the Flugbuch prototype can keep their existing settings. On first use, Taube Monitor reads the old config if the new one is absent. An explicit save writes the settings to the new location and preserves the original file.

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
