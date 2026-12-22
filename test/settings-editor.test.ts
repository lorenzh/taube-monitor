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

function click(editor: Editor, label: string, width?: number, height?: number) {
  const lines = frameLines(editor, width, height);
  const row = lines.findIndex((line) => line.includes(label));
  expect(row).toBeGreaterThanOrEqual(0);
  const offset = lines[row].indexOf(label);
  return editor.mouse({
    kind: "click",
    x: Bun.stringWidth(lines[row].slice(0, offset)) + 1,
    y: row + 1,
  });
}

test("General cycles through the date/time choices with the keyboard and mouse", () => {
  const editor = createSettingsEditor({});
  expect(editor.render(48, 12)).toContain("System default");
  editor.key("End");
  editor.key("Enter");
  expect(editor.render(48, 12)).toContain("English (US)");
  click(editor, "Date/time format");
  expect(editor.render(48, 12)).toContain("English (UK)");
  editor.key("Enter");
  expect(editor.render(48, 12)).toContain("German");
  expect(editor.key("Ctrl+s")).toBe("save");
  expect(editor.draft().dateTimeFormat).toBe("de-DE");
  editor.key("Enter");
  expect(editor.draft().dateTimeFormat).toBe("system");
});

test("keyboard cycles the preset, reorders and hides columns, then saves", () => {
  const initial: SettingsDraft = { columns: ["started", "session", "status"] };
  const editor = createSettingsEditor(initial);

  press(editor, "Enter", "Tab", "Down", "Right", "Space");
  expect(frameLines(editor, 24, 5).at(-2)).toContain("[Save] [Cancel]");
  expect(editor.key("Ctrl+s")).toBe("save");
  expect(editor.draft()).toEqual({
    preset: "vim",
    columns: ["session", "status"],
  });
  expect(initial).toEqual({ columns: ["started", "session", "status"] });

  click(editor, "Restore automatic columns");
  expect(editor.draft().columns).toBeUndefined();
  expect(frameLines(editor).join("\n")).toMatch(/Columns +automatic/);
});

test("model and effort are automatic columns and can be added to custom columns", () => {
  const automatic = createSettingsEditor({});
  click(automatic, "Columns");
  expect(frameLines(automatic).join("\n")).toMatch(
    /\[x\] model[\s\S]*\[x\] effort/,
  );

  const explicit = createSettingsEditor({ columns: ["session", "status"] });
  click(explicit, "Columns");
  click(explicit, "[ ] effort");
  click(explicit, "[ ] model");
  expect(explicit.key("Ctrl+s")).toBe("save");
  expect(resolveMonitorConfig(explicit.draft()).columns).toEqual([
    "session",
    "status",
    "effort",
    "model",
  ]);
});

test("mouse control defaults on and can be re-enabled with the keyboard", () => {
  const editor = createSettingsEditor({});
  expect(frameLines(editor).join("\n")).toMatch(/Mouse control +On/);
  click(editor, "Mouse control");
  expect(editor.draft().mouseEnabled).toBe(false);
  expect(editor.key("Ctrl+s")).toBe("save");
  const restored = createSettingsEditor(editor.draft());
  expect(frameLines(restored).join("\n")).toMatch(/Mouse control +Off/);
  press(restored, "Down", "Space");
  expect(restored.draft().mouseEnabled).toBe(true);
});

test("the context column is available in settings and excluded from automatic layouts", () => {
  const editor = createSettingsEditor({});
  click(editor, "Columns");
  expect(frameLines(editor).join("\n")).toContain("[ ] context");
  expect(editor.draft().columns).toBeUndefined();
  click(editor, "[ ] context");
  expect(editor.key("Ctrl+s")).toBe("save");
  expect(editor.draft().columns?.at(-1)).toBe("context");
  click(editor, "Restore automatic columns");
  expect(frameLines(editor).join("\n")).toContain("[ ] context");
  expect(editor.draft().columns).toBeUndefined();
});

test("mouse wheels and rendered arrows reorder columns in compact and framed settings", () => {
  for (const [width, height] of [
    [24, 4],
    [40, 12],
  ]) {
    const editor = createSettingsEditor({ columns: ["session", "status"] });
    editor.key("Tab");
    for (let index = 0; index < 2; index++)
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
    expect(click(editor, "[Save", width, height)).toBe("save");
    expect(click(editor, "[Cancel", width, height)).toBe("cancel");
  }
});

test("tabs isolate sections, preserve focus, and keep click targets inside the frame", () => {
  const editor = createSettingsEditor({ columns: ["session", "status"] });
  const lines = frameLines(editor);
  expect(lines[0]).toMatch(/^╭─ Settings ─+╮$/u);
  expect(lines[1]).toMatch(/\[General\] +Columns +Shortcuts/);
  const [preset, mouse, theme] = lines.filter((line) =>
    /Preset|Mouse control|Theme/.test(line),
  );
  expect(preset).toMatch(/^│ › Preset +default +│$/u);
  expect(preset.indexOf("default")).toBe(mouse.indexOf("On"));
  expect(preset.indexOf("default")).toBe(theme.indexOf("dark"));
  expect(lines.join("\n")).not.toContain("[x] session");
  expect(lines.at(-2)).toMatch(/^│ .*\[Save Ctrl\+S\] \[Cancel Esc\].* │$/u);
  expect(lines.at(-1)).toMatch(/^╰─+╯$/u);

  click(editor, "Columns");
  const columns = frameLines(editor);
  expect(columns[1]).toMatch(/General +\[Columns\] +Shortcuts/);
  expect(columns.join("\n")).not.toContain("Mouse control");
  const row = columns.findIndex((line) => line.includes("[x] session")) + 1;
  for (const [x, y] of [
    [1, row],
    [2, row],
    [50, row],
    [72, row],
    [60, 2],
    [4, 50],
  ]) {
    expect(editor.mouse({ kind: "click", x, y })).toBeUndefined();
  }
  expect(editor.draft()).toEqual({ columns: ["session", "status"] });
  click(editor, "[x] session");
  expect(editor.draft().columns).toEqual(["status"]);

  editor.key("Tab");
  expect(frameLines(editor, 24, 5)[1]).toContain("Gen Col [Keys]");
  expect(frameLines(editor, 24, 5)[2]).toContain("› Move up");
  editor.key("PageDown");
  expect(frameLines(editor, 24, 5)[2]).toContain("› Move down");
  editor.key("Tab");
  expect(frameLines(editor).join("\n")).toContain("› Preset");
  editor.key("Tab");
  expect(frameLines(editor).join("\n")).toMatch(/› +\[ \] session/u);
});

test("captures uppercase, punctuation, and menu keys as aliases and restores preset keys", () => {
  const initial: SettingsDraft = { bindings: { help: ["!"] } };
  const editor = createSettingsEditor(initial);
  click(editor, "Shortcuts");
  click(editor, "Help  ");
  press(editor, "Down", "Enter", "Z", "Up", "Enter", ",");
  for (const id of ["Space", "Backspace", "Ctrl+a"]) press(editor, "Enter", id);
  click(editor, "Back to settings");
  expect(click(editor, "[Save")).toBe("save");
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
  click(customized, "Shortcuts");
  click(customized, "Restore all preset keys");
  expect(customized.draft()).toEqual({ preset: "vim" });
  expect(click(customized, "[Save")).toBe("save");
});

test("shortcut edits use the effective prompt keys and restore implicit fallbacks", () => {
  const editor = createSettingsEditor({
    bindings: { help: ["p", "Tab", "n"] },
  });
  click(editor, "Shortcuts");
  const shortcuts = frameLines(editor).join("\n");
  expect(shortcuts).toMatch(/Toggle item +P /);
  expect(shortcuts).toMatch(/Next message +\(no keys\)/);
  click(editor, "Toggle item");
  expect(frameLines(editor).join("\n")).toContain("Remove P");
  click(editor, "Add key");
  editor.key("x");
  expect(editor.draft().bindings?.togglePrompt).toEqual(["P", "x"]);
  click(editor, "Restore preset keys");
  expect(editor.draft().bindings?.togglePrompt).toBeUndefined();
  expect(frameLines(editor).join("\n")).toContain("Remove P");
  expect(editor.key("Ctrl+s")).toBe("save");
});

test("capture can bind Enter and arrows, and Escape cancels the entire editor", () => {
  const editor = createSettingsEditor({});
  click(editor, "Shortcuts");
  click(editor, "Help  ");
  const picker = frameLines(editor);
  expect(picker[0]).toMatch(/^╭─ Keys for Help ─+╮$/u);
  expect(picker.some((line) => line.includes("Remove ?"))).toBe(true);
  click(editor, "Replace all keys");
  const capture = frameLines(editor);
  expect(capture[0]).toMatch(/^╭─ Press a key for Help ─+ REPLACE KEYS ─╮$/u);
  expect(capture[1]).toMatch(/^│ › Cancel key capture +│$/u);
  expect(capture.at(-2)).toContain("[Save] [Cancel Esc]");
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
  click(editor, "Shortcuts");
  click(editor, "Help  ");
  click(editor, "Replace all keys");
  editor.key("q");
  click(editor, "Back to settings");
  expect(click(editor, "[Save")).toBeUndefined();
  expect(editor.render(24, 5)).toContain('Duplicate key "q"');
  click(editor, "Help  ");
  click(editor, "Remove q");
  click(editor, "Back to settings");
  expect(click(editor, "[Save")).toBeUndefined();
  expect(editor.render(72, 50)).toContain("Add a key for Help");
  click(editor, "Help  ");
  click(editor, "Restore preset keys");
  editor.key("Left");

  click(editor, "Columns");
  click(editor, "[ ] caller");
  expect(editor.draft().columns).toContain("caller");
  click(editor, "[ ] context");
  for (const column of columnNames) click(editor, `[x] ${column}`);
  expect(editor.draft().columns).toEqual([]);
  expect(click(editor, "[Save")).toBeUndefined();
  expect(editor.render(72, 50)).toContain("Enable a column");
  click(editor, "Restore automatic columns");
  expect(click(editor, "[Save")).toBe("save");
});

test("render keeps selection visible and clips terminal cells even after a save error", () => {
  const editor = createSettingsEditor({});
  press(editor, "Tab", "Tab", "End");
  expect(editor.key("Ctrl+s")).toBe("save");
  editor.error("Could not save 録音\x1b[31m settings\nTry again.");
  const original = process.env.NO_COLOR;
  try {
    delete process.env.NO_COLOR;
    const colored = editor.render(72, 10);
    expect(colored).toContain("\x1b[1;96mSettings");
    expect(colored).toContain("\x1b[1;4;96mRestore all preset keys\x1b[0m");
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
  expect(editor.key("Ctrl+s")).toBe("save");
});

test("F2 captures Shift+Tab and preserves explicit Space bindings", () => {
  const editor = createSettingsEditor({
    bindings: { previousPrompt: "u", help: "Space", toggleDetails: "v" },
  });
  click(editor, "Shortcuts");
  click(editor, "Previous message");
  click(editor, "Add key");
  editor.key("Shift+Tab");
  const bindings = resolveMonitorConfig(editor.draft()).bindings;
  expect(bindings.byAction.previousPrompt).toEqual(["u", "Shift+Tab"]);
  expect(bindings.byAction.toggleDetails).toEqual(["v"]);
  expect(bindings.byAction.help).toEqual(["Space"]);
  expect(
    resolveMonitorConfig({ bindings: { help: "Space" } }).bindings.byAction
      .toggleDetails,
  ).toEqual(["Enter"]);
});

test("shows validation errors and retains focus across compact shortcut pages", () => {
  const editor = createSettingsEditor({ theme: "bad theme" });
  expect(editor.key("Ctrl+s")).toBeUndefined();
  expect(frameLines(editor, 72, 10).join("\n")).toContain(
    "Config theme must be a theme name.",
  );

  press(editor, "Tab", "Tab");
  const first = frameLines(editor, 30, 7);
  press(editor, "Shift+PageDown");
  const next = frameLines(editor, 30, 7);
  expect(next.find((line) => line.includes("›"))).not.toEqual(
    first.find((line) => line.includes("›")),
  );
  press(editor, "Shift+PageUp");
  expect(frameLines(editor, 30, 7)).toEqual(first);
  press(editor, "Enter", "Shift+Left");
  expect(frameLines(editor, 30, 7)[0]).toContain("Keys for");
  press(editor, "Left");
  expect(frameLines(editor, 30, 7)).toEqual(first);
});
