# Workflow screens

Design mockups for showing Taube workflow runs in the monitor. All data is synthetic.

Each screen exists twice: a `.png` for people and a `.txt` with the exact characters for agents.
The text files are the reference for layout, column widths and glyphs; the images add colour.

| Screen | Files | Issue |
| --- | --- | --- |
| Session list with grouped runs | `list` | #57 |
| Workflow details, tree view, running | `tree-running` | #58 |
| Workflow details, tree view, failed | `tree-failed` | #58 |
| Workflow details at 110 columns | `tree-110-columns` | #58 |
| Graph view with a loop | `graph-loop` | #59 |
| Graph view with spread and join | `graph-spread` | #59 |
| Graph view with a spread wider than the screen | `graph-wide-spread` | #59 |
| Journal view | `journal` | #60 |
| Journal view at 78 columns | `journal-78-columns` | #60 |
| Session details opened from a step | `session` | #61 |

## Colours in the text files

The text files have no colour. The images use these roles of the active theme:

| Glyph or text | Role |
| --- | --- |
| `●`, `running`, `▼` | running (yellow in the default theme) |
| `✓`, `completed`, `━` | success (green) |
| `✗`, `failed` | failure (red) |
| `○`, `┄`, dashed edges `┆` | muted |
| selected step path, `⧉`, `◀`, `❯`, double border `╔═╗` | accent (purple) |
| row starting with `›` | selected row background |

`╔═╗` marks the selected node in the graph. `┆` marks an edge that has not run.
