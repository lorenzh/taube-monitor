import {
  type ColumnName,
  columnNames,
  commands,
  keysForDraft,
  presetNames,
  resolveMonitorConfig,
  type SettingsDraft,
  type ShortcutAction,
} from "./monitor-config.ts";
import type { MonitorMouseEvent } from "./monitor-input.ts";
import {
  clean,
  clip,
  pad,
  paint,
  rule,
  selectionMarker,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";

import { builtinNames, initialTheme } from "./themes.ts";
import { dateTimeFormats } from "./timestamp-display.ts";

type Result = "save" | "cancel" | undefined;
type Row = {
  label: string;
  value?: string;
  activate: () => Result;
  column?: ColumnName;
  earlier?: boolean;
  later?: boolean;
};

const actions = Object.keys(commands) as ShortcutAction[];
const automaticColumns: readonly ColumnName[] = columnNames.filter(
  (column) => column !== "caller",
);
const tabs = ["General", "Columns", "Shortcuts"] as const;
type Tab = (typeof tabs)[number];
type Position = { selected: number; top: number };
type Hit = { first: number; last: number; activate: () => Result };

function actionLabel(action: ShortcutAction) {
  // Keep the persisted action names compatible with existing shortcut files.
  if (action === "togglePrompt") return "Toggle item";
  if (action === "nextPrompt") return "Next message";
  if (action === "previousPrompt") return "Previous message";
  if (action === "toggleDetails") return "Open details / toggle item";
  const words = action.replace(
    /[A-Z]/g,
    (letter) => ` ${letter.toLowerCase()}`,
  );
  return words[0].toUpperCase() + words.slice(1);
}

export function createSettingsEditor(
  initial: SettingsDraft,
  themeNames = builtinNames,
  preview?: (name: string) => void,
) {
  const settings = structuredClone(initial);
  let tab: Tab = "General";
  const positions = new Map<Tab, Position>();
  let selected = 0;
  let top = 0;
  let binding: ShortcutAction | undefined;
  let mainPosition = { selected: 0, top: 0 };
  let capture: "add" | "replace" | undefined;
  let message = "";
  let pageSize = 1;
  const hits = new Map<number, Hit[]>();

  function selectTab(next: Tab): undefined {
    if (binding) closeBinding();
    if (tab === next) return;
    positions.set(tab, { selected, top });
    tab = next;
    ({ selected, top } = positions.get(next) ?? { selected: 0, top: 0 });
  }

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
    const columns = settings.columns ?? automaticColumns;
    settings.columns = columns.includes(column)
      ? columns.filter((name) => name !== column)
      : [...columns, column];
    selectColumn(column);
    message = "";
  }

  function moveColumn(column: ColumnName, direction: -1 | 1): undefined {
    const columns = [...(settings.columns ?? automaticColumns)];
    const index = columns.indexOf(column);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= columns.length) return;
    [columns[index], columns[target]] = [columns[target], columns[index]];
    settings.columns = columns;
    selectColumn(column);
    message = "";
  }

  function selectColumn(column: ColumnName) {
    selected = columnRows().findIndex((row) => row.column === column);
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
    const keys = keysForDraft(settings)[action];
    return [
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
      ...keys.map((key, index) => ({
        label: `Remove ${clean(key)}`,
        activate: () =>
          setKeys(
            action,
            keys.filter((_, i) => i !== index),
          ),
      })),
      {
        label: "Restore preset keys",
        activate: (): undefined => {
          restoreKeys(action);
          selected = 0;
        },
      },
      { label: "Back to settings", activate: closeBinding },
    ];
  }

  function generalRows(): Row[] {
    const preset = settings.preset ?? "default";
    const dateTimeIndex = dateTimeFormats.findIndex(
      ({ value }) => value === (settings.dateTimeFormat ?? "system"),
    );
    return [
      {
        label: "Preset",
        value: preset,
        activate: (): undefined => {
          settings.preset =
            presetNames[(presetNames.indexOf(preset) + 1) % presetNames.length];
          message = "";
        },
      },
      {
        label: "Mouse control",
        value: settings.mouseEnabled === false ? "Off" : "On",
        activate: (): undefined => {
          settings.mouseEnabled = settings.mouseEnabled === false;
          message = "";
        },
      },
      {
        label: "Theme",
        value: settings.theme ?? initialTheme,
        activate: (): undefined => {
          const index = themeNames.indexOf(settings.theme ?? initialTheme);
          settings.theme = themeNames[(index + 1) % themeNames.length];
          message = "";
          try {
            preview?.(settings.theme);
          } catch (failure) {
            error(
              failure instanceof Error
                ? failure.message
                : "Unable to preview theme.",
            );
          }
        },
      },
      {
        label: "Date/time format",
        value: dateTimeFormats[dateTimeIndex]?.label,
        activate: (): undefined => {
          settings.dateTimeFormat =
            dateTimeFormats[(dateTimeIndex + 1) % dateTimeFormats.length].value;
          message = "";
        },
      },
    ];
  }

  function columnRows(): Row[] {
    const visible = settings.columns ?? automaticColumns;
    const ordered = [
      ...visible,
      ...columnNames.filter((name) => !visible.includes(name)),
    ];
    return [
      {
        label: settings.columns ? "Restore automatic columns" : "Columns",
        value: settings.columns ? undefined : "automatic",
        activate: (): undefined => {
          delete settings.columns;
          message = "";
        },
      },
      ...ordered.map((column) => {
        const index = visible.indexOf(column);
        return {
          label: `[${index >= 0 ? "x" : " "}] ${column}`,
          earlier: index > 0,
          later: index >= 0 && index < visible.length - 1,
          column,
          activate: () => toggleColumn(column),
        };
      }),
    ];
  }

  function shortcutRows(): Row[] {
    const byAction = keysForDraft(settings);
    return [
      ...actions.map((action) => {
        const keys = byAction[action];
        return {
          label: actionLabel(action),
          value: clean(keys.join(", ")) || "(no keys)",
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
    if (binding) return bindingRows(binding);
    if (tab === "Columns") return columnRows();
    if (tab === "Shortcuts") return shortcutRows();
    return generalRows();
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

    const framed = width >= 20 && height >= 5;
    const inset = framed ? 2 : 0;
    const inside = width - 2 * inset;
    const lines: string[] = [];
    const menu = rows();
    const focus = capture ? 0 : Math.min(selected, menu.length - 1);
    const title =
      capture && binding
        ? `Press a key for ${actionLabel(binding)}`
        : binding
          ? `Keys for ${actionLabel(binding)}`
          : "Settings";
    const feedback = message
      ? wrapText(inside >= 32 ? `Error · ${message}` : message, inside)
      : [];

    function row(line: string) {
      lines.push(
        framed
          ? paint("│ ", "edge") + pad(line, inside) + paint(" │", "edge")
          : line,
      );
    }

    function hit(
      offset: number,
      cells: number,
      activate: Hit["activate"],
      y = lines.length,
    ) {
      if (cells <= 0) return;
      const first = inset + offset + 1;
      const target = { first, last: first + cells - 1, activate };
      const targets = hits.get(y) ?? [];
      targets.push(target);
      hits.set(y, targets);
    }

    function buttons(
      items: {
        text: string;
        tone?: "focus" | "shortcut";
        activate: Hit["activate"];
      }[],
      suffix = "",
      gap = " ",
    ) {
      let offset = 0;
      const buttons = items.map(({ text, tone, activate }) => {
        const cells = widthOf(text);
        hit(offset, cells, activate, lines.length + 1);
        offset += cells + gap.length;
        return tone ? paint(text, tone) : text;
      });
      row(buttons.join(gap) + suffix);
    }

    const footer = [
      [capture ? "[Save]" : "[Save Ctrl+S]", "[Cancel Esc]"],
      ["[Save]", "[Cancel]"],
      ["Save", "Cancel"],
      ["Save", "Esc"],
      ["S", "×"],
    ].find(([save, cancel]) => widthOf(`${save} ${cancel}`) <= inside);
    const showFooter = Boolean(footer && height > 1);
    const tabLabels =
      !binding && height >= (framed ? 5 : 3)
        ? [tabs, ["Gen", "Col", "Keys"], ["G", "C", "S"]].find(
            (labels) => widthOf(labels.join(" ")) + 2 <= inside,
          )
        : undefined;
    const showTitle = framed || Boolean(binding && height >= (capture ? 1 : 3));
    const remaining =
      height -
      Number(framed) -
      Number(showTitle) -
      Number(Boolean(tabLabels)) -
      Number(showFooter);
    const titleError = framed && remaining === 1 && feedback.length > 0;
    const visibleFeedback = titleError
      ? []
      : feedback.slice(0, Math.max(0, remaining - 1));
    pageSize = Math.max(1, remaining - visibleFeedback.length);
    const start = Math.max(
      focus - pageSize + 1,
      Math.min(top, focus, Math.max(0, menu.length - pageSize)),
    );
    if (!capture) {
      selected = focus;
      top = start;
    }
    const labelWidth = Math.min(
      Math.floor((inside - 3) * 0.6),
      Math.max(
        tab === "General" && inside >= 36 ? Math.floor(inside / 3) : 0,
        ...menu
          .filter((entry) => entry.value !== undefined)
          .map((entry) => widthOf(entry.label)),
      ),
    );
    const end = Math.min(
      start + Math.max(0, remaining - visibleFeedback.length),
      menu.length,
    );
    if (framed) {
      const badge =
        capture === "add"
          ? "ADD KEY"
          : capture
            ? "REPLACE KEYS"
            : end - start < menu.length
              ? `${start + 1}–${end}/${menu.length}`
              : "";
      const heading = titleError ? message : title;
      lines.push(
        rule(
          clip(heading, width - 6),
          widthOf(heading + badge) + 10 <= width ? badge : "",
          width,
        ),
      );
    } else if (showTitle) {
      row(paint(clip(title, inside), "title"));
    }
    if (tabLabels) {
      buttons(
        tabs.map((name, index) => ({
          text: name === tab ? `[${tabLabels[index]}]` : tabLabels[index],
          tone: name === tab ? "focus" : undefined,
          activate: () => selectTab(name),
        })),
        "",
        inside >= 36 ? "   " : " ",
      );
    }

    const spaceGeneralRows =
      tab === "General" && !binding && pageSize > 2 * menu.length;
    for (let index = start; index < end; index++) {
      if (spaceGeneralRows) row("");
      const entry = menu[index];
      const isSelected = index === focus;
      const marker = selectionMarker(isSelected);
      const arrows = entry.column
        ? `${entry.earlier ? "←" : " "} ${entry.later ? "→" : " "} `
        : "";
      const lead = clip(marker + arrows, inside, "");
      const available = inside - widthOf(lead);
      const aligned = entry.value !== undefined && labelWidth > 0;
      const name = clip(entry.label, aligned ? labelWidth : available);
      const label = paint(name, isSelected ? "focus" : "label");
      const value = aligned
        ? clip(` ${entry.value}`, available - labelWidth)
        : "";
      row(
        (isSelected ? paint(lead, "title") : lead) +
          (aligned
            ? pad(label, labelWidth) +
              paint(value, tab === "Shortcuts" ? "shortcut" : "value")
            : label),
      );
      const activate = () => {
        if (!capture) selected = index;
        return entry.activate();
      };
      hit(0, Math.min(inside, widthOf(marker)), activate);
      hit(
        widthOf(lead),
        widthOf(aligned ? pad(name, labelWidth) + value : name),
        activate,
      );
      if (entry.column) {
        const column = entry.column;
        if (entry.earlier && inside > 2)
          hit(2, 1, () => moveColumn(column, -1));
        if (entry.later && inside > 4) hit(4, 1, () => moveColumn(column, 1));
      }
    }

    const footerHints = capture
      ? []
      : [
          !binding ? "Tab sections" : "← back",
          "↑/↓ move",
          "Enter choose",
          tab === "Columns" && !binding ? "←/→ reorder" : "",
        ].filter(Boolean);
    let footerSuffix = "";
    let extraHints = "";
    if (showFooter && footer && footerHints.length) {
      const hint = `  ${footerHints.join("  ")}`;
      if (widthOf(footer.join(" ") + hint) <= inside)
        footerSuffix = paint(hint, "edge");
      else if (end - start + visibleFeedback.length < remaining)
        extraHints = clip(hint.trimStart(), inside);
    }

    while (
      lines.length <
      height -
        visibleFeedback.length -
        Number(showFooter) -
        Number(framed) -
        Number(Boolean(extraHints))
    )
      row("");
    if (extraHints) row(paint(extraHints, "edge"));
    for (const line of visibleFeedback) row(paint(line, "title"));
    if (showFooter && footer) {
      buttons(
        [
          { text: footer[0], tone: "shortcut", activate: save },
          { text: footer[1], tone: "shortcut", activate: () => "cancel" },
        ],
        footerSuffix,
      );
    }
    if (framed) lines.push(paint(`╰${"─".repeat(width - 2)}╯`, "edge"));
    return lines.map((line) => pad(line, width)).join("\n");
  }

  function key(id: string): Result {
    if (id === "Escape") return "cancel";
    if (capture && binding) {
      setKeys(
        binding,
        capture === "add" ? [...keysForDraft(settings)[binding], id] : [id],
      );
      capture = undefined;
      hits.clear();
      return;
    }
    if (id === "Ctrl+s") return save();
    const menu = rows();
    selected = Math.min(selected, menu.length - 1);
    const current = menu[selected];
    // Shift with a navigation key moves through the menu like the plain key.
    switch (id.replace(/^Shift\+/, "")) {
      case "Up":
        selected = Math.max(0, selected - 1);
        break;
      case "Down":
        selected = Math.min(menu.length - 1, selected + 1);
        break;
      case "PageUp":
        selected = Math.max(0, selected - pageSize);
        break;
      case "PageDown":
        selected = Math.min(menu.length - 1, selected + pageSize);
        break;
      case "Tab":
        selectTab(tabs[(tabs.indexOf(tab) + 1) % tabs.length]);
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
    const hit = hits
      .get(event.y)
      ?.find(({ first, last }) => event.x >= first && event.x <= last);
    if (!hit) return;
    hits.clear();
    return hit.activate();
  }

  return { render, key, mouse, draft: () => structuredClone(settings), error };
}
