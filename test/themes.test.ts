import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSettingsEditor } from "../src/settings-editor.ts";
import { paint } from "../src/terminal-chrome.ts";
import { loadThemes, themeRenderer } from "../src/themes.ts";

test("loads JSON and YAML from Taube home and isolates malformed or ambiguous themes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "monitor-theme-"));
  const old = process.env.LOSOFT_TAUBE_HOME;
  process.env.LOSOFT_TAUBE_HOME = dir;
  try {
    expect((await loadThemes()).names).toEqual(["default", "light", "dark"]);
    const themeDir = join(dir, "themes");
    await mkdir(themeDir);
    await Promise.all(
      Object.entries({
        "mint.yaml":
          'extends: light\ncolors:\n  accent: "#018274"\n  answer: "#03695d"\n  queued: "#123456"',
        "night.json": '{"extends":"dark","colors":{"muted":"#998877"}}',
        "bad.yml": "colors: {accent: invalid}",
        "double.json": '{"colors":{}}',
        "double.yaml": "colors: {}",
        "default.yml": 'colors: {prompt: "#345678"}',
      }).map(([name, data]) => writeFile(join(themeDir, name), data)),
    );
    const themes = await loadThemes();
    expect(themes.get("mint")).toEqual({
      ...themes.get("light"),
      accent: "#018274",
      answer: "#03695d",
      queued: "#123456",
    });
    expect(themes.get("night")).toEqual({
      ...themes.get("dark"),
      muted: "#998877",
    });
    expect(themes.get()).toEqual(themes.get("dark"));
    expect(themes.get("default")).toEqual({});
    expect(() => themes.get("double")).toThrow(/Multiple theme files/);
    expect(() => themes.get("bad")).toThrow(/bad.yml/);
    expect(() => themes.get("missing")).toThrow(/missing/);
  } finally {
    if (old === undefined) delete process.env.LOSOFT_TAUBE_HOME;
    else process.env.LOSOFT_TAUBE_HOME = old;
    await rm(dir, { recursive: true, force: true });
  }
});

test("recolors the same frame and restores background and foreground after resets", () => {
  const old = process.env.NO_COLOR;
  try {
    delete process.env.NO_COLOR;
    const frame = "\x1b[1;95mPrompt\x1b[0m  Answer";
    expect(themeRenderer({})(frame)).toBe(frame);
    const render = themeRenderer({
      background: "#010203",
      foreground: "#050607",
      prompt: "#aabbcc",
    });
    const baseline = "\x1b[38;2;5;6;7m\x1b[48;2;1;2;3m";
    expect(render(frame)).toBe(
      baseline +
        "\x1b[1;38;2;170;187;204mPrompt\x1b[0m" +
        baseline +
        "  Answer\x1b[0m",
    );
    process.env.NO_COLOR = "1";
    expect(render("Prompt  Answer")).toBe("Prompt  Answer");
  } finally {
    if (old === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = old;
  }
});

test("both palettes distinguish session roles without changing the text or its width", async () => {
  const themes = await loadThemes();
  const original = process.env.NO_COLOR;
  try {
    delete process.env.NO_COLOR;
    const roles = [
      "project",
      "harness",
      "prompt",
      "answer",
      "shortcut",
      "value",
      "running",
      "queued",
    ] as const;
    for (const name of ["dark", "light"]) {
      const render = themeRenderer(themes.get(name));
      const foregrounds = roles.map((role) => {
        const rendered = render(paint("界", role));
        expect(Bun.stripANSI(rendered)).toBe("界");
        expect(Bun.stringWidth(rendered)).toBe(2);
        const rgb = /38;2;(\d+;\d+;\d+)m界/u.exec(rendered)?.[1];
        expect(rgb).toBeDefined();
        return rgb;
      });
      expect(new Set(foregrounds).size).toBe(roles.length);
    }
    expect(themeRenderer(themes.get("default"))(paint("WAIT", "queued"))).toBe(
      "\x1b[34mWAIT\x1b[0m",
    );
  } finally {
    if (original === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = original;
  }
});

test("cycles and previews user themes in the settings draft", () => {
  const previews: string[] = [];
  const editor = createSettingsEditor(
    { theme: "default" },
    ["default", "light", "dark", "mint"],
    (name) => {
      previews.push(name);
    },
  );
  editor.key("Down");
  editor.key("Down");
  for (let i = 0; i < 3; i++) editor.key("Enter");
  expect(previews).toEqual(["light", "dark", "mint"]);
  expect(editor.draft().theme).toBe("mint");
  expect(editor.key("Ctrl+s")).toBe("save");
});

test("keeps a failed theme preview editable and shows the error in the dialog", () => {
  const editor = createSettingsEditor(
    { theme: "default" },
    ["default", "broken", "dark"],
    (name) => {
      if (name === "broken") throw new Error("Unable to load theme.");
    },
  );
  editor.key("Down");
  editor.key("Down");
  editor.key("Enter");
  const lines = Bun.stripANSI(editor.render(40, 8)).split("\n");
  expect(lines[1]).toContain("[General]");
  expect(
    lines.some((line) => line.includes("› Theme") && line.includes("broken")),
  ).toBe(true);
  expect(lines.at(-3)).toContain("Unable to load theme.");
  editor.key("Enter");
  expect(editor.draft().theme).toBe("dark");
  expect(editor.render(40, 8)).not.toContain("Unable to load theme.");
  expect(editor.key("Escape")).toBe("cancel");
});

test("follows file symlinks and reports invalid targets as theme errors", async () => {
  const dir = await mkdtemp(join(tmpdir(), "monitor-theme-links-"));
  const old = process.env.LOSOFT_TAUBE_HOME;
  process.env.LOSOFT_TAUBE_HOME = dir;
  try {
    const themeDir = join(dir, "themes");
    await mkdir(themeDir);
    await writeFile(join(dir, "palette"), '{"colors":{"accent":"#abcdef"}}');
    await symlink("../palette", join(themeDir, "linked.json"));
    await symlink("..", join(themeDir, "directory.yml"));
    await symlink("../missing", join(themeDir, "broken.json"));
    await mkdir(join(themeDir, "skipped.json"));
    const themes = await loadThemes();
    expect(themes.names).toEqual([
      "default",
      "light",
      "dark",
      "broken",
      "directory",
      "linked",
    ]);
    expect(themes.get("linked")).toEqual({ accent: "#abcdef" });
    expect(() => themes.get("directory")).toThrow(
      "Invalid theme directory.yml.",
    );
    expect(() => themes.get("broken")).toThrow("Invalid theme broken.json.");
  } finally {
    if (old === undefined) delete process.env.LOSOFT_TAUBE_HOME;
    else process.env.LOSOFT_TAUBE_HOME = old;
    await rm(dir, { recursive: true, force: true });
  }
});
