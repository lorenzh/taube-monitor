import type { Dirent } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { isObject } from "./taube/values.ts";
import { taubeHome } from "./taube-home.ts";

export { taubeHome };

const dark = {
  background: "#19182a",
  foreground: "#edeaf6",
  muted: "#a8a2ba",
  accent: "#c5a6ff",
  project: "#8ebdff",
  harness: "#ffae91",
  prompt: "#ff9ed5",
  answer: "#78dfd0",
  shortcut: "#f6d582",
  value: "#b1c5ff",
  running: "#7dd9ff",
  queued: "#d3a6e8",
  completed: "#9bdc91",
  failed: "#ff919e",
  interrupted: "#ffbf69",
  redirected: "#9d8fc0",
};
const light = {
  background: "#faf7f2",
  foreground: "#282438",
  muted: "#645e71",
  accent: "#63389c",
  project: "#245ba4",
  harness: "#964122",
  prompt: "#99346f",
  answer: "#006b61",
  shortcut: "#76551c",
  value: "#4b519a",
  running: "#006887",
  queued: "#7047a0",
  completed: "#286438",
  failed: "#ab2c47",
  interrupted: "#865000",
  redirected: "#6d6188",
} satisfies typeof dark;
type Colors = Partial<typeof dark>;
const builtins = { default: {}, light, dark };
export const initialTheme = "dark";
export const builtinNames = Object.keys(builtins);
export class ThemeError extends Error {}

function customColors(value: unknown): Colors {
  if (
    !isObject(value) ||
    Object.keys(value).some((key) => key !== "extends" && key !== "colors")
  )
    throw new ThemeError(
      "Expected a theme with colors and an optional extends field.",
    );
  const base = value.extends ?? "default";
  if (typeof base !== "string" || !Object.hasOwn(builtins, base))
    throw new ThemeError("Choose default, light or dark for extends.");
  if (!isObject(value.colors))
    throw new ThemeError("Expected a colors object.");
  const colors: Colors = { ...builtins[base as keyof typeof builtins] };
  for (const [key, color] of Object.entries(value.colors)) {
    if (
      !Object.hasOwn(dark, key) ||
      typeof color !== "string" ||
      !/^#[0-9a-f]{6}$/i.test(color)
    )
      throw new ThemeError("Use a supported color name and a #RRGGBB value.");
    colors[key as keyof Colors] = color;
  }
  return colors;
}

async function readTheme(directory: string, file: Dirent, extension: string) {
  const path = join(directory, file.name);
  try {
    if (file.isSymbolicLink() && !(await stat(path)).isFile())
      throw new Error();
    const source = await readFile(path, "utf8");
    const data =
      extension.toLowerCase() === "json"
        ? JSON.parse(source)
        : parseYaml(source, { logLevel: "silent" });
    return customColors(data);
  } catch (error) {
    const reason =
      error instanceof ThemeError
        ? error.message
        : "Check the file and its syntax.";
    return new ThemeError(`Invalid theme ${file.name}. ${reason}`);
  }
}

export async function loadThemes() {
  const directory = join(taubeHome(), "themes");
  const themes = new Map<string, Colors | ThemeError>(Object.entries(builtins));
  const files = await readdir(directory, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw new ThemeError(
        "Unable to read the themes directory in Taube home.",
      );
    },
  );
  for (const file of files) {
    const match = /^([a-zA-Z0-9][a-zA-Z0-9_-]*)\.(json|ya?ml)$/i.exec(
      file.name,
    );
    if (
      !match ||
      Object.hasOwn(builtins, match[1]) ||
      (!file.isFile() && !file.isSymbolicLink())
    )
      continue;
    const [, name, extension] = match;
    if (themes.has(name)) {
      themes.set(
        name,
        new ThemeError(
          `Multiple theme files are named "${name}". Choose a unique filename.`,
        ),
      );
      continue;
    }
    themes.set(name, await readTheme(directory, file, extension));
  }
  return {
    names: [
      ...builtinNames,
      ...[...themes.keys()]
        .filter((name) => !builtinNames.includes(name))
        .sort(),
    ],
    get(name = initialTheme) {
      const colors = themes.get(name);
      if (!colors)
        throw new ThemeError(
          `Theme "${name}" is missing from the themes directory in Taube home.`,
        );
      if (colors instanceof ThemeError) throw colors;
      return colors;
    },
  };
}

function rgb(hex: string, background = false) {
  const n = Number.parseInt(hex.slice(1), 16);
  return `${background ? 48 : 38};2;${n >> 16};${(n >> 8) & 255};${n & 255}`;
}

// Map styles on the complete frame, including cached turns and Markdown. Restore
// the theme's base after each SGR reset so unstyled text and padding match.
export function themeRenderer(colors: Colors) {
  if (Object.keys(colors).length === 0) return (frame: string) => frame;
  const sgr = (code: string) => `\x1b[${code}m`;
  const base =
    (colors.foreground ? sgr(rgb(colors.foreground)) : "") +
    (colors.background ? sgr(rgb(colors.background, true)) : "");
  const styles = new Map<string, string>([["0", sgr("0") + base]]);
  if (colors.foreground) styles.set("39", sgr(rgb(colors.foreground)));
  if (colors.background) styles.set("49", sgr(rgb(colors.background, true)));
  if (colors.background && colors.muted) {
    // De-emphasize the inactive surface using its own theme on light and dark terminals.
    const muted = Number.parseInt(colors.muted.slice(1), 16);
    const background = Number.parseInt(colors.background.slice(1), 16);
    const channels = [16, 8, 0].map((shift) =>
      Math.round(
        ((muted >> shift) & 255) * 0.6 + ((background >> shift) & 255) * 0.4,
      ),
    );
    styles.set("2;39", sgr(`38;2;${channels.join(";")}`));
  }
  const roles = [
    ["2", "muted", ""],
    ["1;96", "accent", "1;"],
    ["1;4;96", "accent", "1;4;"],
    ["1;95", "prompt", "1;"],
    ["94", "project", ""],
    ["95", "harness", ""],
    ["1;36", "answer", "1;"],
    ["1;33", "shortcut", "1;"],
    ["1;94", "value", "1;"],
    ["96", "running", ""],
    ["34", "queued", ""],
    ["92", "completed", ""],
    ["91", "failed", ""],
    ["93", "interrupted", ""],
    ["90", "redirected", ""],
    ["36", "accent", ""],
    ["35", "prompt", ""],
    ["32", "completed", ""],
    ["31", "failed", ""],
    ["33", "interrupted", ""],
  ] as const;
  for (const [code, role, attributes] of roles) {
    const hex = colors[role];
    if (hex) styles.set(code, sgr(attributes + rgb(hex)));
  }
  return (frame: string) => {
    if (process.env.NO_COLOR !== undefined) return frame;
    return (
      base +
      frame.replace(
        // biome-ignore lint/suspicious/noControlCharactersInRegex: Match only terminal style sequences from the renderer.
        /\x1b\[([\d;]+)m/g,
        (sequence, code) => styles.get(code) ?? sequence,
      ) +
      sgr("0")
    );
  };
}
