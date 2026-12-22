import { randomUUID } from "node:crypto";
import type { Stats } from "node:fs";
import {
  link,
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { Key } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { isObject } from "./taube/values.ts";
import { taubeHome } from "./taube-home.ts";
import { type DateTimeFormat, dateTimeFormats } from "./timestamp-display.ts";

export const presetNames = ["default", "vim", "emacs"] as const;
type Preset = (typeof presetNames)[number];

export const columnNames = [
  "session",
  "host",
  "alias",
  "project",
  "harness",
  "status",
  "model",
  "effort",
  "context",
  "progress",
  "dispatcher",
  "caller",
  "started",
  "finished",
  "duration",
  "directory",
] as const;
export type ColumnName = (typeof columnNames)[number];

const columnAliases = new Map<string, ColumnName>([
  ["departure", "started"],
  ["arrival", "finished"],
  ["flight", "alias"],
  ["origin", "dispatcher"],
  ["aircraft", "harness"],
  ["destination", "directory"],
]);

// Translate configurable shortcuts into the dashboard's existing commands.
export const commands = {
  moveUp: "up",
  moveDown: "down",
  openDetails: "right",
  toggleDetails: "enter",
  back: "left",
  pageUp: "pageup",
  pageDown: "pagedown",
  firstLine: "home",
  lastLine: "end",
  statusFilter: "f",
  harnessFilter: "h",
  hostFilter: "hostFilter",
  hostOverview: "hostOverview",
  dispatcherFilter: "d",
  callerFilter: "a",
  search: "/",
  clearFilters: "c",
  viewFilter: "viewFilter",
  workflowFilter: "workflowFilter",
  workflowValue: "workflowValue",
  workflowStop: "workflowStop",
  switchView: "switchView",
  openGroup: "openGroup",
  copyPath: "copyPath",
  reply: "reply",
  interruptReply: "interruptReply",
  transcriptMode: "m",
  togglePrompt: "p",
  nextPrompt: "tab",
  previousPrompt: "previoustab",
  previousSession: "previoussession",
  nextSession: "nextsession",
  help: "?",
  quit: "quit",
} as const;

export type ShortcutAction = keyof typeof commands;
export type SettingsDraft = {
  theme?: string;
  dateTimeFormat?: DateTimeFormat;
  mouseEnabled?: boolean;
  preset?: Preset;
  bindings?: Partial<Record<ShortcutAction, string | string[]>>;
  columns?: ColumnName[];
};

type Command = (typeof commands)[ShortcutAction];
type Bindings = Readonly<Record<ShortcutAction, readonly string[]>>;

export type Keybindings = {
  readonly byAction: Bindings;
  readonly byKey: ReadonlyMap<string, Command>;
};

export type DashboardOptions = {
  mouseEnabled?: boolean;
  dateTimeFormat?: DateTimeFormat;
  bindings?: Keybindings;
  columns?: readonly ColumnName[];
};

const defaults: Bindings = {
  moveUp: ["Up", "k"],
  moveDown: ["Down", "j"],
  openDetails: ["Right"],
  toggleDetails: ["Enter", "Space"],
  back: ["Left"],
  pageUp: ["PageUp"],
  pageDown: ["PageDown"],
  firstLine: ["Shift+Up", "Home"],
  lastLine: ["Shift+Down", "End"],
  statusFilter: ["f"],
  harnessFilter: ["h"],
  hostFilter: ["Alt+h"],
  hostOverview: ["Alt+o"],
  dispatcherFilter: ["d"],
  callerFilter: ["a"],
  search: ["/"],
  clearFilters: ["c"],
  viewFilter: ["w"],
  workflowFilter: ["Alt+w"],
  workflowValue: ["v"],
  workflowStop: ["s"],
  switchView: ["t"],
  openGroup: ["g"],
  copyPath: ["y"],
  reply: ["r"],
  interruptReply: ["i"],
  transcriptMode: ["m"],
  togglePrompt: ["p"],
  nextPrompt: ["Tab"],
  previousPrompt: ["Shift+Tab"],
  previousSession: ["Shift+Left"],
  nextSession: ["Shift+Right"],
  help: ["?"],
  quit: ["q"],
};

const presets: Record<Preset, Bindings> = {
  default: defaults,
  vim: {
    ...defaults,
    moveUp: ["k", "Up"],
    moveDown: ["j", "Down"],
    openDetails: ["l", "Right"],
    back: ["h", "Left"],
    harnessFilter: ["H"],
    pageUp: ["Ctrl+u", "PageUp"],
    pageDown: ["Ctrl+d", "PageDown"],
    firstLine: ["g", "Shift+Up", "Home"],
    lastLine: ["G", "Shift+Down", "End"],
    // Vim keeps g for the first line.
    openGroup: ["o"],
  },
  emacs: {
    ...defaults,
    moveUp: ["Ctrl+p", "Up"],
    moveDown: ["Ctrl+n", "Down"],
    openDetails: ["Ctrl+f", "Right"],
    back: ["Ctrl+b", "Left"],
    pageUp: ["Alt+v", "PageUp"],
    pageDown: ["Ctrl+v", "PageDown"],
    firstLine: ["Alt+a", "Shift+Up", "Home"],
    lastLine: ["Alt+e", "Shift+Down", "End"],
    search: ["Ctrl+s", "/"],
  },
};

const namedKeys = new Map([
  ["up", "Up"],
  ["down", "Down"],
  ["left", "Left"],
  ["right", "Right"],
  ["pageup", "PageUp"],
  ["pagedown", "PageDown"],
  ["home", "Home"],
  ["end", "End"],
  ["enter", "Enter"],
  ["return", "Enter"],
  ["space", "Space"],
  ["tab", "Tab"],
  ["backspace", "Backspace"],
  ["delete", "Delete"],
]);

const shiftedNavigation = new Set([
  "tab",
  "up",
  "down",
  "left",
  "right",
  "pageup",
  "pagedown",
  "home",
  "end",
]);

function normalizeKey(value: unknown) {
  if (typeof value !== "string") return;
  if (/^[!-~]$/.test(value)) return value;
  const lower = value.toLowerCase();
  // Ctrl+C interrupts. Ctrl+H/I/J/M share terminal codes with editing keys.
  if (/^ctrl\+[abdefgklnopqrstuvwxyz]$/.test(lower))
    return `Ctrl+${lower.at(-1)}`;
  if (/^alt\+[a-z]$/.test(lower)) return `Alt+${lower.at(-1)}`;
  if (lower.startsWith("shift+") && shiftedNavigation.has(lower.slice(6)))
    return `Shift+${namedKeys.get(lower.slice(6))}`;
  return namedKeys.get(lower);
}

function modifiedKeyId({ ctrl, meta, shift, name }: Key) {
  if (!shift && name && /^[a-z]$/.test(name) && !(ctrl && meta))
    return `${ctrl ? "Ctrl" : "Alt"}+${name}`;
}

export function keyId(text: string | undefined, key: Key) {
  if (key.ctrl || key.meta) return modifiedKeyId(key);
  if (text && /^[!-~]$/.test(text)) return text;
  if (key.shift) {
    // Shift with a navigation key can be bound on its own. Unbound, it acts
    // like the plain key, because some layouts reach End only with Shift.
    return key.name && shiftedNavigation.has(key.name)
      ? `Shift+${namedKeys.get(key.name)}`
      : undefined;
  }
  if (text === " ") return "Space";
  return key.name && namedKeys.get(key.name);
}

export class MonitorConfigError extends Error {}

function resolvePreset(value: unknown): Preset {
  const preset = presetNames.find((name) => name === value);
  if (!preset)
    throw new MonitorConfigError(
      `Unknown keyboard preset. Choose ${presetNames.join(", ")}.`,
    );
  return preset;
}

const shortcutFallbacks = [
  ["togglePrompt", "P"],
  ["nextPrompt", "n"],
  ["callerFilter", "A"],
  ["copyPath"],
  ["hostFilter"],
  ["hostOverview"],
  ["viewFilter"],
  ["workflowFilter"],
  ["workflowValue"],
  ["workflowStop"],
  ["switchView"],
  ["openGroup"],
  ["reply"],
  ["interruptReply"],
] as const;

export function keysForDraft({
  preset = "default",
  bindings = {},
}: SettingsDraft): Bindings {
  const byAction = { ...presets[preset] };
  for (const [action, keys] of Object.entries(bindings))
    byAction[action as ShortcutAction] = Array.isArray(keys) ? keys : [keys];

  const assigned = Object.values(bindings)
    .flatMap((keys) => (Array.isArray(keys) ? keys : [keys]))
    .map(normalizeKey);
  if (!bindings.toggleDetails && assigned.includes("Space"))
    byAction.toggleDetails = ["Enter"];
  if (!bindings.previousPrompt && assigned.includes("Shift+Tab"))
    byAction.previousPrompt = [];
  // Only these implicit shortcuts yield. Every other assignment keeps its
  // keys so duplicate validation can report conflicts as before.
  for (const [action, fallback] of shortcutFallbacks) {
    if (Object.hasOwn(bindings, action)) continue;
    const occupied = new Set(
      Object.entries(byAction)
        .filter(([other]) => other !== action)
        .flatMap(([, keys]) => keys.map(normalizeKey)),
    );
    const candidates = fallback
      ? [...byAction[action], fallback]
      : byAction[action];
    const key = candidates.find((key) => !occupied.has(key));
    byAction[action] = key ? [key] : [];
  }
  return byAction;
}

function resolveBindings(preset: Preset, overrides: unknown = {}): Keybindings {
  if (!isObject(overrides))
    throw new MonitorConfigError("Config bindings must be an object.");
  const bindings: SettingsDraft["bindings"] = {};
  for (const [action, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(commands, action))
      throw new MonitorConfigError(
        "Config bindings contains an unknown action.",
      );
    const keys = Array.isArray(value) ? value : [value];
    const normalized = keys.map(normalizeKey);
    if (!normalized.length || normalized.some((key) => key === undefined))
      throw new MonitorConfigError(`Unusable keyboard binding for ${action}.`);
    bindings[action as ShortcutAction] = normalized as string[];
  }

  const byAction = keysForDraft({ preset, bindings });
  const byKey = new Map<string, Command>();
  for (const action of Object.keys(commands) as ShortcutAction[]) {
    for (const key of byAction[action]) {
      if (byKey.has(key))
        throw new MonitorConfigError(
          `Duplicate keyboard binding "${key}" for ${action}.`,
        );
      byKey.set(key, commands[action]);
    }
  }
  return { byAction, byKey };
}

export const defaultBindings = resolveBindings("default");

function resolveColumns(value: unknown): ColumnName[] {
  if (!Array.isArray(value) || !value.length)
    throw new MonitorConfigError("Config columns must be a nonempty array.");
  const columns = value.map((item) => {
    const column =
      columnNames.find((name) => name === item) ??
      (typeof item === "string" ? columnAliases.get(item) : undefined);
    if (!column)
      throw new MonitorConfigError(
        "Config columns contains an unknown column.",
      );
    return column;
  });
  if (new Set(columns).size !== columns.length)
    throw new MonitorConfigError("Config columns contains a duplicate column.");
  return columns;
}

export function resolveMonitorConfig(value: unknown, presetOverride?: string) {
  if (!isObject(value))
    throw new MonitorConfigError("Monitor config must be a JSON object.");
  for (const property of Object.keys(value)) {
    if (
      property !== "theme" &&
      property !== "dateTimeFormat" &&
      property !== "mouseEnabled" &&
      property !== "preset" &&
      property !== "bindings" &&
      property !== "columns"
    )
      throw new MonitorConfigError(
        "Monitor config contains an unknown property.",
      );
  }
  if (
    value.theme !== undefined &&
    (typeof value.theme !== "string" ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value.theme))
  )
    throw new MonitorConfigError("Config theme must be a theme name.");
  const filePreset =
    value.preset === undefined ? "default" : resolvePreset(value.preset);
  const preset =
    presetOverride === undefined ? filePreset : resolvePreset(presetOverride);
  const columns =
    value.columns === undefined ? undefined : resolveColumns(value.columns);
  const { dateTimeFormat: format = "system" } = value;
  const dateTimeFormat = dateTimeFormats.find(
    (choice) => choice.value === format,
  );
  if (!dateTimeFormat)
    throw new MonitorConfigError(
      "Config dateTimeFormat must be system, en-US, en-GB, or de-DE.",
    );
  if (
    value.mouseEnabled !== undefined &&
    typeof value.mouseEnabled !== "boolean"
  )
    throw new MonitorConfigError("Config mouseEnabled must be a boolean.");
  return {
    bindings: resolveBindings(preset, value.bindings),
    columns,
    dateTimeFormat: dateTimeFormat.value,
    mouseEnabled: value.mouseEnabled ?? true,
  };
}

function configPaths() {
  const xdg = process.env.XDG_CONFIG_HOME;
  const base = xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".config");
  return {
    path: join(taubeHome(), "monitor", "config.json"),
    legacyPaths: [
      join(base, "taube-monitor", "config.json"),
      join(base, "flugbuch", "config.json"),
    ],
  };
}

function hasErrorCode(error: unknown, code: string) {
  return isObject(error) && error.code === code;
}

function parseConfig(source: Buffer | undefined): unknown {
  if (source === undefined) return {};
  try {
    return JSON.parse(source.toString("utf8"));
  } catch {
    throw new MonitorConfigError("Malformed JSON in monitor config.json.");
  }
}

export async function readMonitorConfig(presetOverride?: string) {
  const { path, legacyPaths } = configPaths();
  const snapshot =
    (await readSettingsSnapshot(path)) ??
    (await readLegacySettings(legacyPaths))?.snapshot;
  return resolveMonitorConfig(parseConfig(snapshot?.source), presetOverride);
}

function snapshotConfig(source: Buffer, info: Stats, target: string) {
  const { dev, ino, mtimeMs, mode } = info;
  return { source, dev, ino, mtimeMs, mode, target };
}

async function readSettingsSnapshot(path: string) {
  let info: Stats;
  try {
    info = await lstat(path);
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return undefined;
    throw new MonitorConfigError("Unable to read monitor config.json.");
  }
  // Dotfile managers commonly symlink config.json. Replace its target so
  // the link itself survives a save.
  try {
    const target = info.isSymbolicLink() ? await realpath(path) : path;
    const targetInfo = info.isSymbolicLink() ? await stat(target) : info;
    if (!targetInfo.isFile()) throw new Error();
    return snapshotConfig(await readFile(target), targetInfo, target);
  } catch {
    throw new MonitorConfigError("Unable to read monitor config.json.");
  }
}

type SettingsSnapshot = ReturnType<typeof snapshotConfig>;
type SavedSettings = { draft: SettingsDraft; options: DashboardOptions };

async function readLegacySettings(paths: readonly string[]) {
  for (const path of paths) {
    const snapshot = await readSettingsSnapshot(path);
    if (snapshot) return { path, snapshot };
  }
}

function changedConfig() {
  return new MonitorConfigError(
    "Monitor config.json changed outside the editor. Reopen settings before saving.",
  );
}

async function ensureSeparateConfig(
  target: string,
  directory: string,
  legacyPaths: readonly string[],
) {
  const targetDirectory = await realpath(directory);
  const destination = join(targetDirectory, basename(target));
  for (const legacyPath of legacyPaths) {
    const [legacyTarget, legacyDirectory] = await Promise.all([
      realpath(legacyPath).catch(() => undefined),
      realpath(dirname(legacyPath)).catch(() => undefined),
    ]);
    if (
      destination === legacyTarget ||
      (legacyDirectory &&
        destination === join(legacyDirectory, basename(legacyPath)))
    )
      throw new MonitorConfigError(
        "Monitor config.json and the legacy config share a path. Choose a separate location before saving.",
      );
  }
}

async function writeSettings(
  paths: ReturnType<typeof configPaths>,
  source: Buffer,
  expected: SettingsSnapshot | undefined,
  fallback: Awaited<ReturnType<typeof readLegacySettings>>,
) {
  const { path, legacyPaths } = paths;
  const target = expected?.target ?? path;
  const directory = dirname(target);
  const temporary = join(directory, `.config-${randomUUID()}.tmp`);
  const lockPath = join(dirname(path), ".config.lock");
  let cleanup = false;
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await ensureSeparateConfig(target, directory, legacyPaths);
    const file = await open(temporary, "wx", 0o600);
    cleanup = true;
    let saved: SettingsSnapshot;
    try {
      await file.writeFile(source);
      if (expected) await file.chmod(expected.mode & 0o777);
      saved = snapshotConfig(source, await file.stat(), target);
    } finally {
      await file.close();
    }

    // Serialize the snapshot check and publication across settings editors.
    const lock = await open(lockPath, "wx").catch((error: unknown) => {
      if (hasErrorCode(error, "EEXIST"))
        throw new MonitorConfigError(
          "Monitor settings are already being saved.",
        );
      throw error;
    });
    try {
      if (
        !isDeepStrictEqual(await readSettingsSnapshot(path), expected) ||
        (!expected &&
          !isDeepStrictEqual(await readLegacySettings(legacyPaths), fallback))
      )
        throw changedConfig();

      if (expected) {
        await rename(temporary, target);
        cleanup = false;
      } else {
        // Publish the first save only if the destination is still absent.
        await link(temporary, target).catch((error: unknown) => {
          if (hasErrorCode(error, "EEXIST")) throw changedConfig();
          throw error;
        });
      }
      return saved;
    } finally {
      await lock.close().catch(() => {});
      await unlink(lockPath).catch(() => {});
    }
  } catch (error) {
    if (error instanceof MonitorConfigError) throw error;
    throw new MonitorConfigError("Unable to save monitor config.json.");
  } finally {
    if (cleanup) await unlink(temporary).catch(() => {});
  }
}

export async function loadSettingsDocument(
  presetOverride?: string,
): Promise<
  SavedSettings & { save(next: SettingsDraft): Promise<SavedSettings> }
> {
  const paths = configPaths();
  const { path, legacyPaths } = paths;
  let snapshot = await readSettingsSnapshot(path);
  let fallback = snapshot ? undefined : await readLegacySettings(legacyPaths);
  const value = parseConfig((snapshot ?? fallback?.snapshot)?.source);
  const options = resolveMonitorConfig(value, presetOverride);
  let persisted = value as SettingsDraft;
  if (options.columns) persisted = { ...persisted, columns: options.columns };
  let activePreset = resolvePreset(
    presetOverride ?? persisted.preset ?? "default",
  );
  let saving = false;

  return {
    draft: { ...structuredClone(persisted), preset: activePreset },
    options,
    async save(next) {
      if (saving)
        throw new MonitorConfigError(
          "Monitor settings are already being saved.",
        );
      saving = true;
      try {
        const { columns } = resolveMonitorConfig(next);
        const preset = next.preset ?? "default";
        const candidate = {
          ...next,
          columns,
          preset: next.preset === activePreset ? persisted.preset : next.preset,
        };
        let source: Buffer;
        try {
          source = Buffer.from(`${JSON.stringify(candidate, null, 2)}\n`);
        } catch {
          throw new MonitorConfigError("Unable to serialize monitor settings.");
        }
        const saved = parseConfig(source) as SettingsDraft;
        const options = resolveMonitorConfig(saved, preset);
        // Column edits can preserve a file that already depends on a CLI preset.
        if (
          saved.preset !== persisted.preset ||
          !isDeepStrictEqual(saved.bindings, persisted.bindings)
        )
          resolveMonitorConfig(saved);

        snapshot = await writeSettings(paths, source, snapshot, fallback);
        fallback = undefined;
        persisted = saved;
        activePreset = preset;
        return { draft: { ...structuredClone(persisted), preset }, options };
      } finally {
        saving = false;
      }
    },
  };
}
