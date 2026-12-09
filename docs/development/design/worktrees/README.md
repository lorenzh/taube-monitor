# Worktree screens

Design mockups for sessions that Taube dispatched into their own git worktree (lorenzh/taube#152). Groups and workflow runs show their worktrees the same way. All data is synthetic.

Each screen exists twice: a `.png` for people and a `.txt` with the exact characters for agents.
The text files are the reference for layout, column widths and glyphs; the images add colour.

| Screen | Files | Issue |
| --- | --- | --- |
| Session list with worktree sessions | `list` | #71 |
| Session details of a running session in a worktree | `details` | #71 |
| Session details of a finished session in a worktree | `finished` | #71 |

## Colours in the text files

The text files have no colour. The table lists the roles and colours shown in the mockup images.

| Glyph or text | Role |
| --- | --- |
| `●`, `running` | running (yellow) |
| `✓`, `completed`, `━` | success (green) |
| `⑂` | accent (purple) |
| row starting with `›` | selected row background |

`⑂` marks a worktree. A terminal font without it needs a fallback, for example `wt:`.
