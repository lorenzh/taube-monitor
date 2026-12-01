import {
  type ColumnName,
  columnNames,
  commands,
  presetNames,
  resolveMonitorConfig,
  type SettingsDraft,
  type ShortcutAction,
} from "./monitor-config.ts";
import type { MonitorMouseEvent } from "./monitor-input.ts";
import {
  clean,
  clip,
  footerLine,
  pad,
  paint,
  rule,
  selectedRow,
  selectionMarker,
  terminalFrame,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";

type Result = "save" | "cancel" | undefined;
type Row = {
  label: string;
  activate: () => Result;
  column?: ColumnName;
  reorder?: string;
  section?: string;
};

const actions = Object.keys(commands) as ShortcutAction[];
function section(title: string, rows: Row[]): Row[] {
  return rows.map((row) => ({ ...row, section: title }));
}

function actionLabel(action: ShortcutAction) {
  const words = action.replace(
    /[A-Z]/g,
    (letter) => ` ${letter.toLowerCase()}`,
  );
  return words[0].toUpperCase() + words.slice(1);
}

export function createSettingsEditor(initial: SettingsDraft) {
  const settings = structuredClone(initial);
  let selected = 0;
  let top = 0;
  let binding: ShortcutAction | undefined;
  let mainPosition = { selected: 0, top: 0 };
  let capture: "add" | "replace" | undefined;
  let message = "";
  const hits = new Map<
    number,
    { row: number; first: number; last: number; left?: number; right?: number }
  >();

  function error(text: string) {
    message = clean(text);
  }

  function save(): "save" | undefined {
    try {
      resolveMonitorConfig(settings);
      message = "";
      return "save";
    } catch (failure) {
      const missing = actions.find((action) => {
        const keys = settings.bindings?.[action];
        return Array.isArray(keys) && keys.length === 0;
      });
      if (settings.columns?.length === 0)
        error("Enable a column or restore automatic columns.");
      else if (missing)
        error(
          `Add a key for ${actionLabel(missing)} or restore its preset keys.`,
        );
      else if (failure instanceof Error) {
        const detail = failure.message.replace(
          "Duplicate keyboard binding",
          "Duplicate key",
        );
        error(
          detail === failure.message
            ? detail
            : `${detail} Change one assignment.`,
        );
      } else error("Unable to validate settings.");
    }
  }

  function presetBindings() {
    return resolveMonitorConfig({ preset: settings.preset }).bindings.byAction;
  }

  function keysFor(action: ShortcutAction, defaults = presetBindings()) {
    const keys = settings.bindings?.[action];
    if (keys !== undefined) return Array.isArray(keys) ? keys : [keys];
    return defaults[action];
  }

  function setKeys(action: ShortcutAction, keys: string[]): undefined {
    settings.bindings ??= {};
    settings.bindings[action] = keys;
    message = "";
  }

  function restoreKeys(action: ShortcutAction) {
    if (settings.bindings) {
      delete settings.bindings[action];
      if (Object.keys(settings.bindings).length === 0) delete settings.bindings;
    }
    message = "";
  }

  function toggleColumn(column: ColumnName): undefined {
    const columns = settings.columns ?? columnNames;
    settings.columns = columns.includes(column)
      ? columns.filter((name) => name !== column)
      : [...columns, column];
    selectColumn(column);
    message = "";
  }

  function moveColumn(column: ColumnName, direction: -1 | 1) {
    const columns = [...(settings.columns ?? columnNames)];
    const index = columns.indexOf(column);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= columns.length) return;
    [columns[index], columns[target]] = [columns[target], columns[index]];
    settings.columns = columns;
    selectColumn(column);
    message = "";
  }

  function orderedColumns() {
    const visible = settings.columns ?? columnNames;
    return [
      ...visible,
      ...columnNames.filter((name) => !visible.includes(name)),
    ];
  }

  function selectColumn(column: ColumnName) {
    selected = 2 + orderedColumns().indexOf(column);
  }

  function openBinding(action: ShortcutAction): undefined {
    mainPosition = { selected, top };
    binding = action;
    selected = 0;
    top = 0;
  }

  function closeBinding(): undefined {
    binding = undefined;
    ({ selected, top } = mainPosition);
  }

  function bindingRows(action: ShortcutAction): Row[] {
    const keys = keysFor(action);
    return [
      ...section("Assign keys", [
        {
          label: "Add key",
          activate: (): undefined => {
            capture = "add";
          },
        },
        {
          label: "Replace all keys",
          activate: (): undefined => {
            capture = "replace";
          },
        },
      ]),
      ...section(
        "Current keys",
        keys.map((key, index) => ({
          label: `Remove ${clean(key)}`,
          activate: () =>
            setKeys(
              action,
              keys.filter((_, i) => i !== index),
            ),
        })),
      ),
      ...section("Actions", [
        {
          label: "Restore preset keys",
          activate: (): undefined => {
            restoreKeys(action);
            selected = 0;
          },
        },
        { label: "Back to settings", activate: closeBinding },
      ]),
    ];
  }

  function mainRows(): Row[] {
    const preset = settings.preset ?? "default";
    const visible = settings.columns ?? columnNames;
    const defaults = presetBindings();
    return [
      ...section("Defaults", [
        {
          label: `Preset: ${preset} (cycle)`,
          activate: (): undefined => {
            settings.preset =
              presetNames[
                (presetNames.indexOf(preset) + 1) % presetNames.length
              ];
            message = "";
          },
        },
      ]),
      ...section("Dashboard columns", [
        {
          label: settings.columns
            ? "Restore automatic columns"
            : "Columns: automatic",
          activate: (): undefined => {
            delete settings.columns;
            message = "";
          },
        },
        ...orderedColumns().map((column) => {
          const index = visible.indexOf(column);
          const left = index > 0 ? "←" : " ";
          const right = index >= 0 && index < visible.length - 1 ? "→" : " ";
          return {
            label: `[${index >= 0 ? "x" : " "}] ${column}`,
            reorder: `${left} ${right} `,
            column,
            activate: () => toggleColumn(column),
          };
        }),
      ]),
      ...section("Keyboard shortcuts", [
        ...actions.map((action) => {
          const keys = keysFor(action, defaults);
          return {
            label: `${actionLabel(action)}: ${clean(keys.join(", ")) || "(no keys)"}`,
            activate: () => openBinding(action),
          };
        }),
        {
          label: "Restore all preset keys",
          activate: (): undefined => {
            delete settings.bindings;
            message = "";
          },
        },
      ]),
      ...section("Changes", [
        { label: "Save settings", activate: save },
        { label: "Cancel settings", activate: () => "cancel" },
      ]),
    ];
  }

  function rows(): Row[] {
    if (capture)
      return [
        {
          label: "Cancel key capture",
          activate: (): undefined => {
            capture = undefined;
          },
        },
      ];
    return binding ? bindingRows(binding) : mainRows();
  }

  function render(width: number, height: number) {
    width = Math.floor(width);
    height = Math.floor(height);
    hits.clear();
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width < 1 ||
      height < 1
    )
      return "";

    const frame = terminalFrame(width, height);
    const menu = rows();
    const focus = capture ? 0 : Math.min(selected, menu.length - 1);
    const title =
      capture && binding
        ? `Press a key for ${actionLabel(binding)}`
        : binding
          ? `Keys for ${actionLabel(binding)}`
          : "TAUBE MONITOR settings";
    const badge =
      capture === "add"
        ? "ADD KEY"
        : capture
          ? "REPLACE KEYS"
          : binding
            ? "SHORTCUT"
            : "";
    const lines: string[] = [];
    if (capture || height >= 3) {
      const titleBar = frame.framed
        ? rule(
            clip(title, width - 6),
            widthOf(title + badge) + 10 <= width ? badge : "",
            width,
          )
        : paint(clip(title, width), "title");
      lines.push(titleBar);
    }

    // Reserve a row for the current choice whenever the key prompt leaves room.
    let page = height - lines.length - Number(frame.framed);
    const feedback = message
      ? wrapText(
          frame.inside >= 32 ? `Error · ${message}` : message,
          frame.inside,
        ).slice(0, Math.max(0, page - 1))
      : [];
    page -= feedback.length;

    const hints: string[] = [];
    if (page > 1) {
      const controls = capture
        ? "Esc cancels settings"
        : width >= 55
          ? "↑/↓ move · Enter/Space choose · Ctrl+S save · Esc cancel"
          : "Ctrl+S save · Esc cancel";
      hints.push(controls);
      page--;
    }
    if (!binding && page >= 4) {
      hints.push(
        width >= 36
          ? "←/→ reorder columns · Home/End jump"
          : "←/→ reorder columns",
      );
      page--;
    }

    function visibleRows(start: number) {
      const visible: { index: number; heading?: string }[] = [];
      let room = page;
      let previousSection: string | undefined;
      for (let index = start; index < menu.length && room > 0; index++) {
        const { section } = menu[index];
        const heading =
          page >= 4 && room > 1 && section !== previousSection
            ? section
            : undefined;
        visible.push({ index, heading });
        room -= heading ? 2 : 1;
        previousSection = section;
      }
      return visible;
    }

    let start = capture
      ? 0
      : Math.max(
          focus - page + 1,
          Math.min(top, focus, Math.max(0, menu.length - page)),
        );
    let visible = visibleRows(start);
    while (page > 0 && (visible.at(-1)?.index ?? -1) < focus) {
      visible = visibleRows(++start);
    }
    if (!capture) {
      selected = focus;
      top = start;
    }
    for (const { index, heading } of visible) {
      if (heading) {
        lines.push(
          frame.framed
            ? rule(heading, "", width, true)
            : paint(clip(heading, width), "title"),
        );
      }
      const entry = menu[index];
      const isSelected = index === focus;
      const marker = selectionMarker(isSelected);
      const label = clip(
        marker + (entry.reorder ?? "") + entry.label,
        frame.inside,
        "",
      );
      const first = frame.inset + 1;
      const last = frame.inset + widthOf(label);
      const left = first + widthOf(marker);
      lines.push(frame.row(selectedRow(pad(label, frame.inside), isSelected)));
      hits.set(lines.length, {
        row: index,
        first,
        last,
        left: entry.reorder ? left : undefined,
        right: entry.reorder ? left + 2 : undefined,
      });
    }
    while (
      lines.length <
      height - feedback.length - hints.length - Number(frame.framed)
    )
      lines.push(frame.row(""));
    for (const line of feedback)
      lines.push(frame.row(paint(clip(line, frame.inside, ""), "failed")));
    if (frame.framed) lines.push(frame.bottom());
    lines.push(...hints.map((hint) => footerLine(hint, width)));
    return lines.map((line) => pad(line, width)).join("\n");
  }

  function key(id: string): Result {
    if (id === "Escape") return "cancel";
    if (capture && binding) {
      setKeys(binding, capture === "add" ? [...keysFor(binding), id] : [id]);
      capture = undefined;
      hits.clear();
      return;
    }
    if (id === "Ctrl+s") return save();
    const menu = rows();
    selected = Math.min(selected, menu.length - 1);
    const current = menu[selected];
    switch (id) {
      case "Up":
        selected = Math.max(0, selected - 1);
        break;
      case "Down":
        selected = Math.min(menu.length - 1, selected + 1);
        break;
      case "Home":
        selected = 0;
        break;
      case "End":
        selected = menu.length - 1;
        break;
      case "Left":
      case "Right":
        if (current.column) moveColumn(current.column, id === "Left" ? -1 : 1);
        else if (id === "Left" && binding) closeBinding();
        break;
      case "Enter":
      case "Space":
        hits.clear();
        return current.activate();
      default:
        return;
    }
    hits.clear();
  }

  function mouse(event: MonitorMouseEvent): Result {
    if (event.kind !== "click") {
      if (!capture) key(event.kind === "wheelUp" ? "Up" : "Down");
      return;
    }
    const hit = hits.get(event.y);
    if (!hit || event.x < hit.first || event.x > hit.last) return;
    const row = rows()[hit.row];
    hits.clear();
    if (!capture) selected = hit.row;
    if (row.column && (event.x === hit.left || event.x === hit.right)) {
      moveColumn(row.column, event.x === hit.left ? -1 : 1);
      return;
    }
    return row.activate();
  }

  return { render, key, mouse, draft: () => structuredClone(settings), error };
}
