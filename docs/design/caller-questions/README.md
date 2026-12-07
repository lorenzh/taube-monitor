# Caller question screens

Design mockups for the Taube agent tools `ask_caller`, `progress`, `note`/`notes` and `brief` in the monitor. An agent asks its caller a question, reports its progress phase, writes notes to its group and rereads its brief with all questions, answers and notes. The monitor only shows questions and answers. It never answers them: the caller, usually the orchestrating agent, answers through the Taube CLI. All data is synthetic.

Each screen exists twice: a `.png` for people and a `.txt` with the exact characters for agents.
The text files are the reference for layout, column widths and glyphs; the images add colour.

| Screen | Files | Issue |
| --- | --- | --- |
| Session list with a pending question and a progress column | `list` | #90 |
| Session details header while the agent continues during a pending question | `header` | #89 |
| Pending question, collapsed | `question-pending` | #89 |
| Pending question, expanded | `question-pending-expanded` | #89 |
| Answered question, collapsed | `question-answered` | #89 |
| Answered question, expanded | `question-answered-expanded` | #89 |
| Answer applied automatically after the deadline, collapsed | `question-auto-applied` | #89 |
| Two questions among tool groups in one session | `two-questions` | #89 |
| Collapsed questions at 90 columns | `narrow-collapsed` | #89 |
| Expanded question at 90×45, scrolled | `narrow-expanded` | #89 |
| The same expanded question in full at 90 columns | `narrow-expanded-full` | #89 |
| Group notes | `notes` | #91 |
| Writing a group note | `note-write` | #91 |
| Brief with questions, answers and notes | `brief` | #92 |

## Colours in the text files

The text files have no colour. The table lists the roles and colours shown in the mockup images (dark theme).

| Glyph or text | Role |
| --- | --- |
| `?`, `pending`, `? ASK`, `question pending` | pending question (amber) |
| `?` and `→` of an answered question | answered (green) |
| `?` and `→` of an applied recommendation, `auto-applied` | auto-applied (purple) |
| `★ recommended` | recommendation (teal) |
| `◇` | progress update (default text) |
| `✎` | note from an agent (default text) |
| `┃ ›` | message or note from the caller (pink) |
| `→` on the second line of a question | the answer |
| `▸`, `▾` | collapsed or expanded group, like tool call groups |
| `●`, `running` | running (cyan) |
| `◌`, `WAIT` | queued (purple) |
| row or time starting with `›` | selected row or timeline item |

## Collapsed questions

A collapsed question always takes two lines. The first line is `▸ ?` and the question text, cut only at the end of the line. The second line starts under the question text and shows either `pending` or `→` with the answer: the chosen options or the text, then who answered and when, and the number of files. An answer applied after the deadline shows the recommendation and `auto-applied, no answer by …`. Without colour, the word `pending` or the `→` answer line still shows the state.

The deadline and the recommendation appear only in the expanded question and in the **Status** row of the details. Enter, Space and `p` expand and collapse a question, and ↑/↓ moves between questions and tool groups.

## Open question

Should the monitor stay read-only for notes too? If it does, the `w` shortcut and the `note-write` screen go away.
