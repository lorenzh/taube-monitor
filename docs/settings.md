---
title: Settings
description: Change the keyboard preset, mouse control, date and time format, columns and themes, and choose Taube home.
tags: [terminal, settings, themes]
keywords: [settings, Taube home, LOSOFT_TAUBE_HOME, config.json, keyboard presets, columns, themes, NO_COLOR, date format]
---

# Settings

Press F2 to open settings over the current view. Use Tab or click a tab to switch between **General** (preset, mouse control, theme and date/time format), **Columns**, and **Shortcuts**. Ctrl-S saves and applies changes, except while **Add key** or **Replace keys** waits for a key: then Ctrl+S becomes the new key. Esc cancels and returns to the previous view.

In **F2 → General → Date/time format**, choose **System default**, **English (US)**, **English (UK)** or **German**. The default is the system format, taken from `LC_ALL`, `LC_TIME` or `LANG`. You can also set `"dateTimeFormat"` in `monitor/config.json` to `system`, `en-US`, `en-GB` or `de-DE`. Times stay in your local time zone. A timestamp from an earlier day includes the date when it fits.

Press ? for keyboard help. Scroll the shortcut list with ↑/↓ or Page Up/Page Down. Esc returns to the same session and scroll position.

## Taube home

Set `LOSOFT_TAUBE_HOME` to choose the Taube home directory. If it is unset or blank, the monitor and plugin check the legacy `LOSOFT_TABE_HOME` variable, then fall back to `~/.taube`. The monitor and the plugin resolve relative paths from their working directories. Published Taube versions from 0.1.9 onward support custom homes. Other builds must report the configured path with `taube --print-home`. The monitor saves settings to `monitor/config.json` inside Taube home.

## Settings file

```json
{
  "preset": "vim",
  "mouseEnabled": true,
  "theme": "dark",
  "bindings": { "transcriptMode": ["m", "M"] },
  "columns": ["project", "caller", "harness", "alias", "session", "status", "context", "duration", "directory"]
}
```

Enable **Caller** in **F2 → Columns** to show the caller host and conversation ID in the overview. Use **F2 → Shortcuts** to remap the caller filter (`callerFilter`). List columns in priority order. The monitor drops the rightmost columns when the terminal gets narrow. Omit `columns` for the automatic layout. The automatic layout includes **Model** and **Effort** when the terminal is wide enough. With groups or workflows in the list, it shows **Name / member** (or **Name / step** for workflows), **Progress** and **Target cwd** instead. Add `progress` to a saved column list to show it there. A saved column list keeps its own selection, so add `model` and `effort` there if you want those columns. Pass `--preset default`, `--preset vim` or `--preset emacs` to override the saved preset for one run.

Enable **context** in **F2 → Columns** or add `"context"` to `columns`.
It shows the rounded percentage of the session's context window in use, or **—**
when usage is unavailable or the row represents a group or workflow. The header reads **Ctx**
when space is tight. The column is off in automatic layouts.

The automatic layout includes **Host** when the monitor watches connected remote hosts. In a
custom layout, enable **Host** under **F2 → Columns** or add `"host"` to
`columns` in the settings file. **Host** identifies where Taube runs the
session. **Caller** identifies the agent and conversation that dispatched it.

If there is no config in Taube home, the monitor reads the old `taube-monitor/config.json` or `flugbuch/config.json` under `XDG_CONFIG_HOME` (normally `~/.config`). Saving in F2 migrates your settings to Taube home.

## Themes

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
