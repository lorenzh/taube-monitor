import { dialogBounds, dialogMouse, overlayDialog } from "./dialog.ts";
import {
  type DashboardOptions,
  defaultBindings,
  type ShortcutAction,
} from "./monitor-config.ts";
import type { MonitorMouseEvent } from "./monitor-input.ts";
import {
  clip,
  pad,
  paint,
  rule,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";

const keyLabels = new Map([
  ["Up", "↑"],
  ["Down", "↓"],
  ["Left", "←"],
  ["Right", "→"],
  ["PageUp", "PgUp"],
  ["PageDown", "PgDn"],
]);

export function keyLabel(key: string): string {
  // ⇧ matches the printed Shift key and keeps the help key column narrow.
  if (key.startsWith("Shift+")) return `⇧${keyLabel(key.slice(6))}`;
  return keyLabels.get(key) ?? key;
}

type Shortcut = readonly [
  key: ShortcutAction | readonly [string],
  meaning: string,
];
const groups: readonly (readonly [string, readonly Shortcut[]])[] = [
  [
    "Navigation",
    [
      ["moveUp", "Previous row or item; scroll up in Compare"],
      ["moveDown", "Next row or item; scroll down in Compare"],
      ["pageUp", "Move back one page of sessions or scroll up a page"],
      ["pageDown", "Move ahead one page of sessions or scroll down a page"],
      ["firstLine", "Jump to first list row or first line"],
      ["lastLine", "Jump to last list row or last line"],
      ["openDetails", "Open at latest event, or unfold a group or workflow"],
      [
        "toggleDetails",
        "Open a workflow, group or step session, or toggle the focused item",
      ],
      ["back", "Return to the previous view, fold a group or workflow"],
    ],
  ],
  [
    "List filters",
    [
      ["statusFilter", "Cycle status filter, including worktree sessions"],
      ["harnessFilter", "Cycle harness"],
      ["dispatcherFilter", "Cycle dispatcher"],
      ["callerFilter", "Cycle caller conversation"],
      [
        "search",
        "Search ACP ID, Taube ID, alias, caller, dispatcher or harness, worktree, branch, group, member, workflow or step",
      ],
      [
        "viewFilter",
        "Switch view: all rows, workflows, others, groups, singles",
      ],
      ["clearFilters", "Clear all filters"],
      [["Backspace"], "Erase a character in search"],
      [["Enter"], "Accept search"],
      [["Esc"], "Cancel search"],
    ],
  ],
  [
    "Details",
    [
      ["switchView", "Switch group details between Overview and Compare"],
      ["openGroup", "Open the group details or workflow of a session"],
      ["copyPath", "Copy worktree path"],
      ["reply", "Reply: Enter sends, Alt+Enter or Ctrl+O adds a line"],
      [
        "interruptReply",
        "Interrupt and send. In a plain terminal, set TAUBE_DISPATCHER to enable it",
      ],
      [["⚑ / !perm"], "Pending permission request, shown read-only"],
      [
        "transcriptMode",
        "Switch between Formatted and Plain in session details",
      ],
      ["togglePrompt", "Expand or collapse the focused item"],
      ["nextPrompt", "Jump to your next message"],
      ["previousPrompt", "Jump to your previous message"],
      [
        "previousSession",
        "Show the previous session, group member or workflow step",
      ],
      ["nextSession", "Show the next session, group member or workflow step"],
    ],
  ],
  [
    "Monitor",
    [
      ["help", "Toggle keyboard help"],
      [["Esc"], "Close help or details"],
      [["F2"], "Open settings"],
      [["F3"], "Stop the selected live run, or the group in its details"],
      ["quit", "Quit from the dashboard or details"],
      [["Ctrl+C"], "Quit anytime"],
      ["workflowFilter", "Cycle workflow name"],
      ["switchView", "Workflow details · Tree, Graph or Journal"],
      ["workflowValue", "Show or hide a workflow value"],
      ["workflowStop", "Confirm stopping this workflow"],
      [["f"], "Journal · filter by selected step or show all"],
      [["End"], "Journal · resume following the newest event"],
      [["Enter"], "Journal · return to the event’s step"],
      [["Esc"], "Leave workflow details"],
      ["hostFilter", "Cycle connected host"],
      ["hostOverview", "Show host overview"],
    ],
  ],
];
const mouseGroup = [
  "Mouse",
  [
    [
      ["Click"],
      "Open session details, toggle a long message or tool group or use a footer shortcut",
    ],
    [["Wheel"], "Move selection or scroll details and help"],
  ],
] as const;

function shortcutLines(
  keys: string,
  meaning: string,
  width: number,
  keyWidth: number,
) {
  if (width < 24) {
    const indent = width >= 8 ? "  " : "";
    return [
      ...wrapText(keys, width).map((line) => paint(line.trim(), "shortcut")),
      ...wrapText(meaning, width - indent.length).map(
        (line) => indent + line.trim(),
      ),
    ];
  }
  const labels = wrapText(keys, keyWidth);
  const descriptions = wrapText(meaning, width - keyWidth - 2);
  return Array.from(
    { length: Math.max(labels.length, descriptions.length) },
    (_, i) =>
      `${pad(paint(labels[i]?.trim() ?? "", "shortcut"), keyWidth)}  ${descriptions[i]?.trim() ?? ""}`,
  );
}

function helpColumn(
  width: number,
  bindings: NonNullable<DashboardOptions["bindings"]>,
  groups: readonly (readonly [string, readonly Shortcut[]])[],
) {
  const sections = groups.map(([title, entries]) => ({
    title,
    entries: entries.map(([keys, meaning]) => ({
      keys:
        typeof keys === "string"
          ? bindings.byAction[keys].map(keyLabel).join(" / ") || "Unbound"
          : keys[0],
      meaning,
    })),
  }));
  const keyWidth = Math.min(
    Math.floor((width * 2) / 5),
    Math.max(
      ...sections.flatMap(({ entries }) =>
        entries.map(({ keys }) => widthOf(keys)),
      ),
    ),
  );
  const lines: string[] = [];
  for (const { title, entries } of sections) {
    if (lines.length) lines.push("");
    lines.push(paint(clip(title, width), "accent"));
    for (const { keys, meaning } of entries)
      lines.push(...shortcutLines(keys, meaning, width, keyWidth));
  }
  return lines;
}

function helpLines(
  width: number,
  bindings: NonNullable<DashboardOptions["bindings"]>,
  mouseEnabled: boolean,
) {
  const pointer = mouseEnabled ? [mouseGroup] : [];
  if (width < 86) return helpColumn(width, bindings, [...groups, ...pointer]);
  const gap = "    ";
  const leftWidth = Math.floor((width - gap.length) / 2);
  const [navigation, filters, details, monitor] = groups;
  const left = helpColumn(leftWidth, bindings, [
    navigation,
    details,
    ...pointer,
  ]);
  const right = helpColumn(width - gap.length - leftWidth, bindings, [
    filters,
    monitor,
  ]);
  return Array.from({ length: Math.max(left.length, right.length) }, (_, i) =>
    right[i] ? pad(left[i] ?? "", leftWidth) + gap + right[i] : (left[i] ?? ""),
  );
}

// The active keys of a pair of actions, such as "k/j scroll". An unbound
// action is left out, and a pair without keys yields nothing.
function pairHint(
  bindings: NonNullable<DashboardOptions["bindings"]>,
  actions: readonly [ShortcutAction, ShortcutAction],
  label: string,
) {
  const keys = actions
    .map((action) => bindings.byAction[action][0])
    .filter((key): key is string => key !== undefined)
    .map(keyLabel);
  return keys.length ? `${keys.join("/")} ${label}` : "";
}

// Scroll and page hints of a scrollable dialog, from the active bindings,
// most important first.
export function dialogScrollKeys(
  bindings: NonNullable<DashboardOptions["bindings"]> = defaultBindings,
) {
  return [
    pairHint(bindings, ["moveUp", "moveDown"], "scroll"),
    pairHint(bindings, ["pageUp", "pageDown"], "page"),
  ].filter(Boolean);
}

function scrollHint(
  bindings: NonNullable<DashboardOptions["bindings"]>,
  width: number,
) {
  const primary = (action: ShortcutAction) =>
    keyLabel(bindings.byAction[action][0]);
  const step = `${primary("moveUp")}/${primary("moveDown")}`;
  const page = `${primary("pageUp")}/${primary("pageDown")}`;
  return (
    [`${step} scroll  ${page} page`, `${step} scroll`, step].find(
      (text) => widthOf(text) <= width,
    ) ?? ""
  );
}

function helpLayout(
  columns: number,
  rows: number,
  bindings: NonNullable<DashboardOptions["bindings"]>,
  mouseEnabled: boolean,
) {
  const preferredWidth = Math.min(
    columns >= 100 ? 96 : 76,
    columns >= 24 ? columns - 2 : columns,
  );
  const preferredHeight = rows >= 8 ? rows - 2 : rows;
  const available = dialogBounds(
    columns,
    rows,
    preferredWidth,
    preferredHeight,
  );
  const { width } = available;
  const framed = width >= 10 && available.height >= 4;
  const border = framed ? 1 : 0;
  const inset = framed && width >= 24 ? 2 : border;
  const inside = width - 2 * inset;
  const content = helpLines(inside, bindings, mouseEnabled);
  const title = framed || available.height >= 3;
  const chrome = Number(title) + 1 + border;
  const bounds = dialogBounds(
    columns,
    rows,
    preferredWidth,
    Math.min(preferredHeight, content.length + chrome),
  );
  return { bounds, width, framed, inset, inside, title, chrome, content };
}

export function createKeyboardHelp() {
  let scroll = 0;
  let capacity = 1;
  let maxScroll = 0;
  let hit:
    | {
        bounds: ReturnType<typeof dialogBounds>;
        row: number;
        column: number;
        width: number;
      }
    | undefined;

  function key(action: string) {
    switch (action) {
      case "?":
      case "left":
      case "escape":
        return true;
      case "up":
      case "k":
        scroll--;
        break;
      case "down":
      case "j":
        scroll++;
        break;
      case "pageup":
        scroll -= capacity;
        break;
      case "pagedown":
        scroll += capacity;
        break;
      case "home":
        scroll = 0;
        break;
      case "end":
        scroll = maxScroll;
        break;
    }
    scroll = Math.max(0, Math.min(scroll, maxScroll));
    return false;
  }

  function mouse(event: MonitorMouseEvent) {
    if (!hit) return false;
    const local = dialogMouse(event, hit.bounds);
    if (!local) return false;
    if (local.kind !== "click")
      return key(local.kind === "wheelUp" ? "up" : "down");
    return (
      local.y === hit.row &&
      local.x >= hit.column &&
      local.x < hit.column + hit.width
    );
  }

  function render(
    background: string,
    columns: number,
    rows: number,
    { bindings = defaultBindings, mouseEnabled = true }: DashboardOptions,
  ) {
    const { bounds, width, framed, inset, inside, title, chrome, content } =
      helpLayout(columns, rows, bindings, mouseEnabled);
    capacity = bounds.height - chrome;
    maxScroll = Math.max(0, content.length - capacity);
    scroll = Math.min(scroll, maxScroll);

    const close =
      ["Esc Close", ...(mouseEnabled ? ["Close"] : []), "Esc", "×"].find(
        (label) => widthOf(label) <= inside,
      ) ?? "";
    const lines: string[] = [];
    const row = (line: string) =>
      paint(framed ? pad("│", inset) : "", "edge") +
      pad(line, inside) +
      paint(framed ? `${" ".repeat(inset - 1)}│` : "", "edge");
    if (title)
      lines.push(
        framed
          ? rule(clip("Keyboard help", width - 5), "", width)
          : paint(clip("Keyboard help", width), "accent"),
      );
    lines.push(...content.slice(scroll, scroll + capacity).map(row));
    const hint =
      maxScroll && capacity > 0
        ? scrollHint(bindings, inside - widthOf(close) - 2)
        : "";
    hit = {
      bounds,
      row: lines.length + 1,
      column: inset + 1,
      width: widthOf(close),
    };
    lines.push(
      row(
        pad(
          paint(close, mouseEnabled ? "focus" : "title"),
          inside - widthOf(hint),
        ) + paint(hint, "edge"),
      ),
    );
    if (framed) lines.push(paint(`╰${"─".repeat(width - 2)}╯`, "edge"));
    return overlayDialog(background, lines.join("\n"), bounds);
  }

  return { key, mouse, render };
}
