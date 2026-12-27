---
title: Settings
description: Change the keyboard preset, mouse control, date and time format, columns and themes, and choose Taube home.
tags: [terminal, settings, themes]
keywords: [settings, Taube home, LOSOFT_TAUBE_HOME, config.json, keyboard presets, columns, themes, NO_COLOR, date format]
---

# Settings

Press F2 to open settings over the current view. There are three tabs. Switch
between them with Tab or a click.

| Tab | What you can change |
| --- | --- |
| **General** | Keyboard preset, mouse control, theme and date/time format |
| **Columns** | Which columns the list shows, and their order (← and →) |
| **Shortcuts** | The keys of each action |

Ctrl+S saves and applies your changes. Esc cancels and returns to the previous
view. While **Add key** or **Replace all keys** waits for a key, Ctrl+S becomes
the new key instead.

Mouse control is on by default. The keyboard presets are `default`, `vim` and
`emacs`. To use another preset for one run, start the monitor with
`--preset default`, `--preset vim` or `--preset emacs`. This overrides the saved
preset.

Press ? to see the active keys. Scroll with ↑/↓ or Page Up/Page Down. Esc returns
to the same session and scroll position. See also
[Keyboard shortcuts](keyboard-shortcuts.md).

## Date and time

By default, dates and times follow your system. The monitor reads `LC_ALL`, then
`LC_TIME`, then `LANG`. To change the format, open
**F2 → General → Date/time format** and choose **System default**,
**English (US)**, **English (UK)** or **German**. In the settings file, set
`"dateTimeFormat"` to `system`, `en-US`, `en-GB` or `de-DE`.

Times always use your local time zone. A timestamp from another day includes the
date when it fits.

## Taube home

Taube home is the directory where Taube keeps its data. The monitor saves its
settings there too, in `monitor/config.json`. The default is `~/.taube`.

Set `LOSOFT_TAUBE_HOME` to use another directory. If it is unset or blank, the
monitor and the plugin check the legacy variable `LOSOFT_TABE_HOME`, and then
fall back to `~/.taube`. They resolve a relative path from their own working
directory.

A custom home needs a published Taube version from 0.1.9 onward. Any other build
must report the configured path with `taube --print-home`.

## Settings file

You can also edit `monitor/config.json` yourself. All properties are optional.

```json
{
  "preset": "vim",
  "mouseEnabled": true,
  "theme": "dark",
  "bindings": { "transcriptMode": ["m", "M"] },
  "columns": ["project", "caller", "harness", "alias", "session", "status", "context", "duration", "directory"]
}
```

| Property | Value | Default |
| --- | --- | --- |
| `preset` | `default`, `vim` or `emacs` | `default` |
| `mouseEnabled` | `true` or `false` | `true` |
| `theme` | A built-in or [custom theme](#themes) | `dark` |
| `dateTimeFormat` | `system`, `en-US`, `en-GB` or `de-DE` | `system` |
| `bindings` | Keys per action: one key or a nonempty array. They replace the preset keys of the action | The keys of the preset |
| `columns` | A nonempty list of [columns](#columns) | The automatic layout |

`taube-monitor --help` lists all action names, key names and columns. If the file
contains any other property, the monitor doesn't start.

If Taube home has no settings file yet, the monitor reads the old
`taube-monitor/config.json` or `flugbuch/config.json` under `XDG_CONFIG_HOME`
(normally `~/.config`). Once you save in F2, your settings move to Taube home.

### Columns

Without `columns`, the monitor picks a layout that fits your terminal:

- **Model** and **Effort** appear when the terminal is wide enough.
- With groups or workflows in the list, you see **Name / member** (or
  **Name / step** for workflows), **Progress** and **Target cwd** instead.
- **Host** appears when the monitor watches connected remote hosts.

If you choose your own columns, the list stays as you saved it. Put the most
important column first, because the monitor drops the rightmost ones when the
terminal gets narrow. You can choose from `session`, `host`, `alias`, `project`,
`harness`, `status`, `model`, `effort`, `context`, `progress`, `dispatcher`,
`caller`, `started`, `finished`, `duration` and `directory`.

Three of them need a few words:

- `context` shows how much of the context window a session uses, as a rounded
  percentage. You see **—** if the usage is unavailable or the row is a group or
  workflow. The header reads **Ctx** when space is tight. The automatic layout
  never includes it.
- `caller` shows the host and conversation ID of the agent that dispatched the
  session. The automatic layout never includes it either. You can remap its
  filter (`callerFilter`) in **F2 → Shortcuts**.
- `host` shows where Taube runs the session. Don't confuse it with the caller.

## Themes

The monitor and the demo start with **dark** unless you have saved another theme.
In **F2 → General → Theme**, press Enter or Space to preview the next one. Ctrl+S
saves it and Esc restores the previous one.

| Theme | Colors |
| --- | --- |
| **default** | The colors and background of your terminal |
| **light**, **dark** | Their own text and background colors |

Projects and harnesses have the same colors in the table and in session details.
Your messages have a colored bar. The light and dark themes show keyboard
shortcuts in gold. If `NO_COLOR` is set, the monitor uses no colors.

### Add your own theme

Create a JSON, YAML or YML file in the `themes/` directory inside Taube home
(`~/.taube/themes/` by default). For example, save this as `themes/lagoon.yaml`:

```yaml
extends: dark
colors:
  accent: "#79dcc8"
  prompt: "#d8afff"
  running: "#79dcc8"
```

Then reopen F2. The picker shows the filename without its extension, here
`lagoon`. The name has to be unique and start with an ASCII letter or digit. After
that you can use ASCII letters, digits, underscores and hyphens. You can't reuse
the three built-in names.

`extends` takes a built-in name and defaults to `default`. In `colors`, list only
the colors you want to change, each as a quoted `#RRGGBB` value. JSON files use
the same fields. These colors are available:

- `background`, `foreground`, `muted`, `accent`
- `project`, `harness`, `prompt`, `answer`
- `shortcut`, `value` (settings values)
- `running`, `queued`, `completed`, `failed`, `interrupted`
- `redirected` (interrupt markers and cancelled turns)
