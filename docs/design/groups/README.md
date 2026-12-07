# Group screens

Design mockups for showing Taube group dispatches (one brief sent to several targets) in the monitor. They reuse the elements of the [workflow screens](../workflows/README.md). All data is synthetic.

Each screen exists twice: a `.png` for people and a `.txt` with the exact characters for agents.
The text files are the reference for layout, column widths and glyphs; the images add colour.

| Screen | Files | Issue |
| --- | --- | --- |
| Session list with grouped members | `list` | #67 |
| Group details, overview | `overview` | #68 |
| Group details, compare view | `compare` | #68 |
| Compare view at 78 columns | `compare-78-columns` | #68 |
| Session details opened from a member | `session` | #69 |

## Colours in the text files

The text files have no colour. The table lists the roles and colours shown in the mockup images.

| Glyph or text | Role |
| --- | --- |
| `●`, `running` | running (yellow) |
| `✓`, `completed`, `━` | success (green) |
| `✗`, `failed` | failure (red) |
| `◌`, `queued`, `┄` | muted |
| `∥`, `⧉`, the selected member in brackets, `╔`, `║`, `═` | accent (purple) |
| row starting with `›` | selected row background |

`∥` marks a group, `⧉` a workflow run. In the compare view, `╔`, `║` and `═` mark the column of the selected member.
