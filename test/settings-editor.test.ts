import { expect, test } from "bun:test";
import {
  columnNames,
  resolveMonitorConfig,
  type SettingsDraft,
} from "../src/monitor-config.ts";
import { createSettingsEditor } from "../src/settings-editor.ts";

type Editor = ReturnType<typeof createSettingsEditor>;

function press(editor: Editor, ...keys: string[]) {
  for (const key of keys) editor.key(key);
}

function frameLines(editor: Editor, width = 72, height = 50) {
  return Bun.stripANSI(editor.render(width, height)).split("\n");
}

function click(editor: Editor, label: string) {
  const lines = frameLines(editor);
  const row = lines.findIndex((line) => line.includes(label));
  expect(row).toBeGreaterThanOrEqual(0);
  const offset = lines[row].indexOf(label);
  return editor.mouse({
    kind: "click",
    x: Bun.stringWidth(lines[row].slice(0, offset)) + 1,
    y: row + 1,
  });
}

test("keyboard cycles the preset, reorders and hides columns, then saves", () => {
  const initial: SettingsDraft = { columns: ["started", "session", "status"] };
  const editor = createSettingsEditor(initial);

  press(editor, "Enter", "Down", "Down", "Right", "Space", "End", "Up");
  expect(frameLines(editor, 24, 4).join("\n")).toContain("› Save settings");
  expect(editor.key("Enter")).toBe("save");
  expect(editor.draft()).toEqual({
    preset: "vim",
    columns: ["session", "status"],
  });
  expect(initial).toEqual({ columns: ["started", "session", "status"] });

  click(editor, "Restore automatic columns");
  expect(editor.draft().columns).toBeUndefined();
  expect(frameLines(editor).join("\n")).toMatch(/Columns +automatic/);
});

test("mouse wheels and rendered arrows reorder columns in compact and framed settings", () => {
  for (const [width, height] of [
    [24, 4],
    [40, 12],
  ]) {
    const editor = createSettingsEditor({ columns: ["session", "status"] });
    for (let index = 0; index < 3; index++)
      editor.mouse({ kind: "wheelDown", x: 1, y: 1 });

    const clickArrow = (label: string, arrow: string) => {
      const lines = frameLines(editor, width, height);
      const row = lines.findIndex((line) => line.includes(label));
      expect(row).toBeGreaterThanOrEqual(0);
      expect(lines[row]).toMatch(/^(?:│ )?› /u);
      const offset = lines[row].indexOf(arrow);
      expect(offset).toBeGreaterThanOrEqual(0);
      editor.mouse({
        kind: "click",
        x: Bun.stringWidth(lines[row].slice(0, offset)) + 1,
        y: row + 1,
      });
    };
    clickArrow("[x] status", "←");
    expect(editor.draft().columns).toEqual(["status", "session"]);
    clickArrow("[x] status", "→");
    expect(editor.draft().columns).toEqual(["session", "status"]);

    click(editor, "[x] session");
    expect(editor.draft().columns).toEqual(["status"]);
    expect(click(editor, "Save settings")).toBe("save");
    expect(click(editor, "Cancel settings")).toBe("cancel");
  }
});

test("framed settings group rows and leave the chrome outside click targets", () => {
  const editor = createSettingsEditor({ columns: ["session", "status"] });
  const lines = frameLines(editor);
  expect(lines[0]).toMatch(/^╭─ TAUBE MONITOR settings ─+╮$/u);
  expect(
    lines
      .filter((line) => line.startsWith("│ ") && line.includes("──"))
      .map((line) => line.slice(2).split("  ─")[0]),
  ).toEqual([
    "Defaults",
    "Dashboard columns  2/10 enabled",
    "Keyboard shortcuts",
    "Changes",
  ]);
  expect(lines[2]).toMatch(/^│ › Preset +default +│$/u);
  expect(lines.at(-3)).toMatch(/^╰─+╯$/u);
  expect(lines.at(-1)).toContain("Ctrl+S save  Esc cancel");

  const row = lines.findIndex((line) => line.includes("[x] session")) + 1;
  for (const [x, y] of [
    [1, row],
    [2, row],
    [50, row],
    [72, row],
    [8, 2],
    [4, 49],
  ]) {
    expect(editor.mouse({ kind: "click", x, y })).toBeUndefined();
  }
  expect(editor.draft()).toEqual({ columns: ["session", "status"] });
  expect(frameLines(editor)[2]).toContain("› Preset");
  click(editor, "[x] session");
  expect(editor.draft().columns).toEqual(["status"]);
});

test("captures uppercase, punctuation, and menu keys as aliases and restores preset keys", () => {
  const initial: SettingsDraft = { bindings: { help: ["!"] } };
  const editor = createSettingsEditor(initial);
  click(editor, "Help  ");
  press(editor, "Down", "Enter", "Z", "Up", "Enter", ",");
  for (const id of ["Space", "Backspace", "Ctrl+a"]) press(editor, "Enter", id);
  click(editor, "Back to settings");
  expect(click(editor, "Save settings")).toBe("save");
  expect(resolveMonitorConfig(editor.draft()).bindings.byAction.help).toEqual([
    "Z",
    ",",
    "Space",
    "Backspace",
    "Ctrl+a",
  ]);

  const copy = editor.draft();
  const keys = copy.bindings?.help;
  if (Array.isArray(keys)) keys.push("X");
  expect(editor.draft().bindings?.help).not.toContain("X");
  expect(initial.bindings?.help).toEqual(["!"]);
  click(editor, "Help  ");
  click(editor, "Restore preset keys");
  expect(editor.render(72, 50)).toContain("Remove ?");
  expect(editor.draft().bindings).toBeUndefined();

  const customized = createSettingsEditor({
    preset: "vim",
    bindings: { help: ["!"], quit: "Q" },
  });
  click(customized, "Restore all preset keys");
  expect(customized.draft()).toEqual({ preset: "vim" });
  expect(click(customized, "Save settings")).toBe("save");
});

test("capture can bind Enter and arrows, and Escape cancels the entire editor", () => {
  const editor = createSettingsEditor({});
  click(editor, "Help  ");
  const picker = frameLines(editor);
  expect(picker[0]).toMatch(/^╭─ Keys for Help ─+╮$/u);
  expect(picker.some((line) => line.startsWith("│ Current keys  1  ─"))).toBe(
    true,
  );
  click(editor, "Replace all keys");
  const capture = frameLines(editor);
  expect(capture[0]).toMatch(/^╭─ Press a key for Help ─+ REPLACE KEYS ─╮$/u);
  expect(capture[1]).toMatch(/^│ › Cancel key capture +│$/u);
  expect(capture.at(-1)).toContain("Esc cancels settings");
  expect(editor.render(24, 2)).toContain("Press a key for Help");
  expect(frameLines(editor, 24, 1)).toEqual(["Press a key for Help    "]);
  editor.key("Enter");
  press(editor, "Home", "Space", "Left");
  expect(editor.draft().bindings?.help).toEqual(["Enter", "Left"]);
  click(editor, "Add key");
  click(editor, "Cancel key capture");
  expect(editor.render(72, 50)).toContain("Keys for Help");
  click(editor, "Add key");
  expect(editor.key("Escape")).toBe("cancel");
});

test("invalid drafts stay editable and can be corrected after a failed save", () => {
  const editor = createSettingsEditor({});
  click(editor, "Help  ");
  click(editor, "Replace all keys");
  editor.key("q");
  click(editor, "Back to settings");
  expect(click(editor, "Save settings")).toBeUndefined();
  expect(editor.render(24, 5)).toContain('Duplicate key "q"');
  click(editor, "Help  ");
  click(editor, "Remove q");
  click(editor, "Back to settings");
  expect(click(editor, "Save settings")).toBeUndefined();
  expect(editor.render(72, 50)).toContain("Add a key for Help");
  click(editor, "Help  ");
  click(editor, "Restore preset keys");
  editor.key("Left");

  for (const column of columnNames) click(editor, `[x] ${column}`);
  expect(editor.draft().columns).toEqual([]);
  expect(click(editor, "Save settings")).toBeUndefined();
  expect(editor.render(72, 50)).toContain("Enable a column");
  click(editor, "Restore automatic columns");
  expect(click(editor, "Save settings")).toBe("save");
});

test("render keeps selection visible and clips terminal cells even after a save error", () => {
  const editor = createSettingsEditor({});
  press(editor, "End", "Up");
  expect(editor.key("Enter")).toBe("save");
  editor.error("Could not save 録音\x1b[31m settings\nTry again.");
  const original = process.env.NO_COLOR;
  try {
    delete process.env.NO_COLOR;
    const colored = editor.render(72, 10);
    expect(colored).toContain("\x1b[1mTAUBE MONITOR settings");
    expect(colored).toContain("\x1b[1;4mSave settings\x1b[0m");
    expect(colored).not.toContain("\x1b[7m");
    expect(colored).toContain(
      "\x1b[1mError · Could not save 録音 settings Try again.",
    );
    expect(colored).toContain("\x1b[2m");

    process.env.NO_COLOR = "1";
    expect(editor.render(72, 10)).toBe(Bun.stripANSI(colored));
    for (const [width, height] of [
      [1, 1],
      [3, 2],
      [12, 4],
      [24, 5],
      [72, 10],
    ]) {
      const frame = editor.render(width, height);
      const lines = frame.split("\n");
      expect(lines).toHaveLength(height);
      expect(lines.some((line) => /^(?:│ )?›/u.test(line))).toBe(true);
      expect(lines.every((line) => Bun.stringWidth(line) === width)).toBe(true);
      expect(frame).not.toContain("\x1b");
    }

    editor.error("A 👩‍💻e\u0301 録音");
    const narrow = frameLines(editor, 4, 9);
    expect(narrow.map((line) => line.trim())).toContain("👩‍💻e\u0301");
    expect(narrow.map((line) => line.trim())).toContain("録音");
  } finally {
    if (original === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = original;
  }
  expect(editor.render(0, 5)).toBe("");
  expect(editor.key("Enter")).toBe("save");
});
