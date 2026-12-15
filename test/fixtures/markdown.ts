// Visible rows from Bun.markdown.ansi at 24 columns, with hyperlinks off.
// The source test checks these constants against the old renderer. The same
// rows are required of the bundled renderer on both runtimes.
export const columns = 24;
export const markdownCases: {
  source: string;
  plain: string[];
  color?: string[];
}[] = [
  { source: "**first**\n\nsecond", plain: ["first", "", "second"] },
  { source: "# Title", plain: ["Title", "====="], color: ["Title", "═════"] },
  {
    source: "## Title\n\n**para**",
    plain: ["Title", "-----", "", "para"],
    color: ["Title", "─────", "", "para"],
  },
  { source: "### Level three", plain: ["Level three"] },
  { source: "[Label](https://a.test)", plain: ["Label (https://a.test)"] },
  { source: "`hi`", plain: ["hi"] },
  { source: "12500. **count**", plain: ["   12500. count"] },
  { source: "2. **one**\n3. two", plain: ["   2. one", "   3. two"] },
  {
    source: "- one\n  - two\n- three",
    plain: ["  * one", "      * two", "  * three"],
    color: ["  • one", "      • two", "  • three"],
  },
  {
    source: "1. **one**\n   1. child\n2. next",
    plain: ["   1. one", "         1. child", "   2. next"],
  },
  {
    source: "> **one**\n>\n> two",
    plain: ["| one", "|", "| two"],
    color: ["│ one", "│", "│ two"],
  },
  {
    source: "---",
    plain: ["------------------------"],
    color: ["────────────────────────"],
  },
  {
    source: "| Key | Val |\n| --- | --- |\n| a | b |",
    plain: [
      "+-----+-----+",
      "| Key | Val |",
      "+-----+-----+",
      "| a   | b   |",
      "+-----+-----+",
    ],
    color: [
      "┌─────┬─────┐",
      "│ Key │ Val │",
      "├─────┼─────┤",
      "│ a   │ b   │",
      "└─────┴─────┘",
    ],
  },
  {
    source: "```text\nabc\n```",
    plain: ["+- text", "| abc", "+-"],
    color: ["┌─ text", "│ abc", "└─"],
  },
  {
    source: "    abc\n",
    plain: ["+-", "| abc", "+-"],
    color: ["┌─", "│ abc", "└─"],
  },
  {
    source: "before\n\n```\nx\n```\n\nafter",
    plain: ["before", "", "+-", "| x", "+-", "", "after"],
    color: ["before", "", "┌─", "│ x", "└─", "", "after"],
  },
];
