import { isKnownStatus } from "./events.ts";
import type { ShortcutAction } from "./monitor-config.ts";
import {
  changesText,
  elapsed,
  queuedCell,
  queuedMark,
  transcriptText,
  worktreeLabel,
  worktreeRows,
} from "./session-presentation.ts";
import type { MonitorSession } from "./state/session.ts";
import { type GroupEntry, groupCosts } from "./state/session-groups.ts";
import {
  clean,
  clip,
  footerLine,
  pad,
  paint,
  rule,
  sectionRule,
  selectionMarker,
  stripAnsi,
  terminalFrame,
  widthOf,
  wrapText,
} from "./terminal-chrome.ts";
import type { TimestampDisplay } from "./timestamp-display.ts";
import type { Transcript, Turn } from "./turns.ts";

type Views = ReadonlyMap<string, Transcript>;
type Primary = (action: ShortcutAction) => string;
export type MemberReader = { session: MonitorSession; live: boolean };
const marks: Record<string, string> = {
  running: "●",
  completed: "✓",
  failed: "✗",
  interrupted: "–",
  queued: queuedMark,
};
const label = (s: MonitorSession) => clean(s.group?.label ?? s.rawId ?? s.id);
const model = (s: MonitorSession) => clean(s.confirmedModel ?? "—");
const mark = (s: MonitorSession) => marks[s.status] ?? "?";
const status = (s: MonitorSession) => `${mark(s)} ${clean(s.status)}`;
const firstLine = (s: string) => clean(s.split(/\r?\n/u)[0]) || "—";
const usage = (s: MonitorSession) =>
  s.contextWindow?.used.toLocaleString("en-US") ?? "—";

function costRows(group: GroupEntry, width: number, height: number) {
  if (height <= 0) return [];
  const { totals, partial } = groupCosts(group);
  if (!totals.size) return [];
  const amounts = [...totals]
    .sort(([a], [b]) => (a < b ? -1 : Number(a > b)))
    .map(
      ([currency, amount]) =>
        `${Number.isFinite(amount) ? amount : "overflow"} ${currency}`,
    );
  const wrapped = wrapText(
    `Reported cost${partial ? " (partial, at least)" : ""}  ${amounts.join(" · ")}`,
    width,
  );
  if (wrapped.length <= height) return wrapped;
  return [
    ...wrapped.slice(0, height - 1),
    clip(`${wrapped[height - 1]} …`, width),
  ];
}

function answerText(turn: Turn) {
  return (
    turn.response ||
    turn.events
      ?.filter((event) => event.type === "text")
      .map((event) => event.text)
      .join("\n\n")
  );
}

function observed(view?: Transcript) {
  const turns = view?.kind === "ready" ? view.turns : undefined;
  const events = [
    ...(view?.kind === "ready" ? (view.runEvents ?? []) : []),
    ...(view?.kind === "ready"
      ? (view.runs ?? []).flatMap((run) => run.runEvents ?? [])
      : []),
    ...(turns ?? []).flatMap((t) => t.events ?? []),
  ];
  const hasHistory =
    turns?.some((t) => t.events !== undefined) ||
    (view?.kind === "ready" &&
      (view.runEvents !== undefined ||
        view.runs?.some((run) => run.runEvents !== undefined)));
  const tools = events.filter((e) => e.type === "tool");
  return {
    brief: turns?.[0]?.prompt,
    answer: turns?.map(answerText).findLast(Boolean) ?? "—",
    failure: turns?.at(-1)?.stopReason,
    tools: hasHistory
      ? String(new Set(tools.map((e) => e.toolCallId)).size)
      : "—",
    now: tools.findLast((e) => !e.finishedAt)?.title,
  };
}

function optionsText(group: GroupEntry, selected?: MonitorSession) {
  const mode = selected?.sessionMode;
  return (
    [
      mode?.requested && mode.requested === mode.applied
        ? mode.applied
        : mode &&
          `Requested ${mode.requested ?? "—"} · Applied ${mode.applied ?? "—"}`,
      group.members.some((s) => s.worktree) && "worktree per member",
    ]
      .filter(Boolean)
      .join(" · ") || "—"
  );
}

function header(
  group: GroupEntry,
  selected: MonitorSession | undefined,
  width: number,
  height: number,
  now: number,
  views: Views,
  times: TimestampDisplay,
) {
  const { members, summary, name, size } = group;
  const count = (state: string) =>
    members.filter((s) => s.status === state).length;
  const done = `${count("completed")} of ${size} done`;
  const duration = elapsed(summary, now);
  const brief =
    "Brief  " +
    firstLine(
      members.map((s) => observed(views.get(s.id)).brief).find(Boolean) ?? "—",
    );
  const compact = `${name} · ${status(summary)} · ${done} · ${duration}`;
  if (height < 20) return [compact];
  if (width < 120) return [compact, brief, ""];
  const pair = (left: string, right: string) =>
    pad(clip(left, Math.floor(width * 0.41) - 2), Math.floor(width * 0.41)) +
    right;
  return [
    pair(
      `Group     ${name} · ${size} members`,
      `Caller host   ${summary.caller?.host ?? "—"}`,
    ),
    pair(
      `Options   ${optionsText(group, selected)}`,
      `Dispatcher    ${summary.dispatcher ?? "—"}`,
    ),
    pair(
      `Started   ${times.display(summary.startedAt, undefined, true)}`,
      `Project       ${summary.dispatcherProject ?? summary.cwd ?? "—"}`,
    ),
    "",
    `Status ${status(summary)}   ${done} · ${count("running")} running · ${count("failed")} failed · ${count("queued")} queued   Duration ${duration}`,
    brief,
    "",
  ];
}

function preview(s: MonitorSession, views: Views, width: number) {
  const data = observed(views.get(s.id));
  const pair = (a: string, b: string) =>
    pad(clip(clean(a), Math.floor(width / 2) - 1), Math.floor(width / 2)) +
    clean(b);
  const location = s.worktree
    ? `Worktree ${s.worktree.path}`
    : `Directory ${s.cwd ?? "—"}`;
  const lines = [
    sectionRule(label(s), "", width),
    pair(
      `Session ${s.acpSessionId ?? s.rawId ?? s.id} · confirmed ${model(s)}`,
      `Now  ${s.status === "running" ? (data.now ?? "—") : "—"}`,
    ),
    pair(location, `Last ${firstLine(data.answer)}`),
  ];
  if (s.status === "queued")
    lines.push(`${queuedCell(s)} · waits for ${clean(s.target)} slot`);
  for (const [title, value, tone] of worktreeRows(s).slice(1)) {
    const line = clip(clean([title, value].filter(Boolean).join("  ")), width);
    lines.push(tone ? paint(line, tone) : line);
  }
  return lines;
}

function overviewTable(
  group: GroupEntry,
  shown: MonitorSession[],
  selected: MonitorSession,
  width: number,
  now: number,
  views: Views,
) {
  const trees = group.members.some((s) => s.worktree);
  const narrow = width < 100;
  const columns = [
    ["LABEL", narrow ? 8 : 10, (s: MonitorSession) => label(s)],
    ["TARGET", narrow ? 6 : 7, (s: MonitorSession) => s.target],
    ["MODEL", 12, model],
    [
      "EFFORT",
      narrow ? 6 : 7,
      (s: MonitorSession) => s.effort ?? s.requestedEffort ?? "—",
    ],
    ["STATUS", narrow ? 11 : 12, status],
    [
      "DURATION",
      narrow ? 7 : 8,
      (s: MonitorSession) => (s.status === "queued" ? "—" : elapsed(s, now)),
    ],
    ["CONTEXT", narrow ? 7 : 8, usage],
    ["TOOLS", 5, (s: MonitorSession) => observed(views.get(s.id)).tools],
    ...(trees && !narrow
      ? ([
          [
            "CHANGES",
            17,
            (s: MonitorSession) =>
              changesText(s.worktree?.changes ?? null).split(" · ")[0],
          ],
        ] as const)
      : []),
  ] as const;
  const tail = narrow ? "" : trees ? "WORKTREE / QUEUE" : "QUEUE";
  const cells = (s?: MonitorSession) =>
    columns
      .map(([title, size, get]) => {
        const text = pad(clip(clean(s ? get(s) : title), size), size);
        if (
          s &&
          title === "STATUS" &&
          (s.status === "queued" || isKnownStatus(s.status))
        )
          return paint(text, s.status);
        return text;
      })
      .join(" ");
  function location(s: MonitorSession) {
    if (s.status === "queued") return `waits for ${clean(s.target)} slot`;
    return clean(s.worktree?.branch || worktreeLabel(s) || "—");
  }
  return [
    `  ${cells()} ${tail}`,
    ...shown.map(
      (s) =>
        `${selectionMarker(s.id === selected.id) + cells(s)}${narrow ? "" : ` ${location(s)}`}`,
    ),
  ];
}

function windowOf<T>(items: T[], index: number, size: number) {
  const start = Math.max(
    0,
    Math.min(index - Math.floor(size / 2), items.length - size),
  );
  return items.slice(start, start + size);
}

function answerLines(s: MonitorSession, views: Views, room: number) {
  const data = observed(views.get(s.id));
  const body = transcriptText(data.answer, room);
  if (s.status === "failed" && data.failure)
    body.unshift(...wrapText(`✗ ${clean(data.failure)}`, room), "");
  if (s.status === "running" && data.now)
    body.push("", ...wrapText(`● ${clean(data.now)}`, room));
  if (s.worktree)
    body.push(
      "",
      ...wrapText(`Changes  ${changesText(s.worktree.changes)}`, room),
    );
  return body;
}

function compareColumn(
  s: MonitorSession,
  width: number,
  rows: number,
  now: number,
  views: Views,
  offsets: Map<number, number>,
  selected: boolean,
  compact: boolean,
) {
  const prefix = compact ? "" : selected ? paint("║ ", "accent") : "  ";
  const room = Math.max(1, width - widthOf(prefix));
  const head = [
    (compact ? "" : selected ? paint("╔ ", "accent") : "  ") +
      clip(`${label(s)}  ${status(s)}  ${elapsed(s, now)}`, room),
    prefix +
      clip(`${model(s)} · ${s.effort ?? "—"} · ${usage(s)} context`, room),
    compact
      ? ""
      : paint(
          (selected ? "═" : "─").repeat(width),
          selected ? "accent" : "edge",
        ),
  ];
  const body = answerLines(s, views, room);
  const index = s.group?.index ?? 0;
  const count = Math.max(1, rows - head.length);
  const offset = Math.min(
    offsets.get(index) ?? 0,
    Math.max(0, body.length - count),
  );
  offsets.set(index, offset);
  return head.concat(
    body.slice(offset, offset + count).map((line) => prefix + line),
  );
}

type QueuedName = { session: MonitorSession; hidden: boolean };

function queuedList(names: QueuedName[], selected?: MonitorSession) {
  const shown = names
    .filter(({ hidden }) => !hidden)
    .map(({ session }) =>
      session === selected
        ? `[${label(session)}] queued`
        : `${label(session)} queued`,
    );
  const hidden = names.length - shown.length;
  return [...shown, ...(hidden ? [`+${hidden} more`] : [])].join(", ");
}

// A queued member has no column, so its name in the bar shows the
// selection. The selected name keeps its room. Other queued names follow
// in dispatch order while they fit, and the rest count as "+N more".
function queuedNames(
  queued: MonitorSession[],
  selected: MonitorSession | undefined,
  room: number,
) {
  const names = queued.map((session) => ({ session, hidden: false }));
  const all = queuedList(names, selected);
  if (!selected || !queued.includes(selected) || widthOf(all) <= room)
    return all;
  for (const name of names) name.hidden = name.session !== selected;
  for (const name of names.filter(({ hidden }) => hidden)) {
    name.hidden = false;
    if (widthOf(queuedList(names, selected)) <= room) continue;
    name.hidden = true;
    break;
  }
  return queuedList(names, selected);
}

function compareSection(
  group: GroupEntry,
  shown: MonitorSession[],
  selected: MonitorSession | undefined,
  width: number,
  hint: string,
) {
  const waiting = group.members.filter((s) => s.status === "queued");
  if (width >= 100) {
    const count = `${shown.length} of ${group.size} side by side`;
    // Leave the view hint its place, as sectionRule needs it plus 5 cells.
    const room = width - widthOf(`Members  ${count} · `) - widthOf(hint) - 5;
    const queued = queuedNames(waiting, selected, room);
    return sectionRule(
      "Members",
      [count, queued].filter(Boolean).join(" · "),
      width,
      hint,
    );
  }
  return narrowBar(
    group,
    shown,
    selected,
    width,
    `  ${strip(group, selected)}  ${hint}`,
  );
}

function strip(group: GroupEntry, selected: MonitorSession | undefined) {
  return group.members
    .map((s) => (s === selected ? `[${mark(s)}]` : mark(s)))
    .join(" ");
}

// Tabs for started members, the queued names and the status strip. A
// selected queued member has no tab, so its queued name takes the room of
// the tabs when both do not fit.
function narrowBar(
  group: GroupEntry,
  shown: MonitorSession[],
  selected: MonitorSession | undefined,
  width: number,
  tail: string,
) {
  const waiting = group.members.filter((s) => s.status === "queued");
  const tabs = shown.length
    ? group.members
        .filter((s) => s.status !== "queued")
        .map((s) => (s === selected ? `[${label(s)}]` : label(s)))
        .join("  ")
    : queuedNames(waiting, selected, width - widthOf(tail) - 4);
  let names =
    widthOf(tabs + tail) > width && selected
      ? `◀ [${label(selected)}] ▶`
      : `◀ ${tabs} ▶`;
  const waits = selected !== undefined && waiting.includes(selected);
  if (waits && shown.length) {
    // The shortest queued text: the selected name and the overflow count.
    const least = queuedNames(waiting, selected, 0);
    if (widthOf(`◀ ${tabs} ▶ · ${least}${tail}`) > width) names = "";
    else names = `◀ ${tabs} ▶`;
  }
  const room = width - widthOf(tail) - (names ? widthOf(names) + 3 : 0);
  const queued = shown.length ? queuedNames(waiting, selected, room) : "";
  return (
    clip([names, queued].filter(Boolean).join(" · "), width - widthOf(tail)) +
    tail
  );
}

export function createGroupPage(initial: GroupEntry) {
  let group = initial;
  let compare = false;
  let selected = initial.members[0].group?.index;
  let readers: MemberReader[] = [];
  const offsets = new Map<number, number>();
  const members = () =>
    compare
      ? group.members.filter((s) => s.status !== "queued")
      : group.members;
  // Compare shows columns only for started members, but a queued member
  // stays selected in its member bar, for example after session details.
  const member = () =>
    group.members.find((s) => s.group?.index === selected) ?? members()[0];
  const session = member;
  const order = (s: MonitorSession) => group.members.indexOf(s);
  // The column window centres on the selected member or, while a queued
  // member is selected, on the started member before it.
  function anchor(all: MonitorSession[], current: MonitorSession) {
    const at = all.indexOf(current);
    if (at >= 0) return at;
    return Math.max(0, all.filter((s) => order(s) < order(current)).length - 1);
  }
  // Step to the previous or next member by group.index. The ends stop.
  function step(direction: number) {
    const current = session();
    if (!current) return;
    const next = group.members[group.members.indexOf(current) + direction];
    if (next) selected = next.group?.index;
  }
  function key(key: string) {
    if (key === "switchView") {
      compare = !compare;
      selected = member()?.group?.index;
      return;
    }
    const current = member();
    if (!current) return;
    if (compare && (key === "up" || key === "down")) {
      const i = current.group?.index ?? 0;
      offsets.set(
        i,
        Math.max(0, (offsets.get(i) ?? 0) + (key === "up" ? -1 : 1)),
      );
      return;
    }
    stepMember(key, current);
  }
  function stepMember(key: string, current: MonitorSession) {
    const keys = compare ? ["previoussession", "nextsession"] : ["up", "down"];
    if (!keys.includes(key)) return;
    const all = members();
    const next =
      key === keys[0]
        ? all.findLast((s) => order(s) < order(current))
        : all.find((s) => order(s) > order(current));
    if (next) selected = next.group?.index;
  }

  function content(
    width: number,
    room: number,
    now: number,
    views: Views,
    primary: Primary,
  ) {
    if (room < 2) {
      readers = [];
      return [];
    }
    const all = members();
    const current = member();
    const index = current ? anchor(all, current) : 0;
    const shortcut = primary("switchView") || "Unbound";
    if (compare) {
      const shown = windowOf(
        all,
        index,
        width < 100 ? 1 : Math.max(1, Math.floor((width + 3) / 39)),
      );
      readers = shown.map((session) => ({
        session,
        live: session.status === "running",
      }));
      const size = Math.max(
        1,
        Math.floor(
          (width - 3 * (shown.length - 1)) / Math.max(1, shown.length),
        ),
      );
      const columns = shown.map((s) =>
        compareColumn(
          s,
          size,
          room - 1,
          now,
          views,
          offsets,
          s === current,
          width < 100,
        ),
      );
      const title = compareSection(
        group,
        shown,
        current,
        width,
        width < 100
          ? `[Compare]  ${shortcut}`
          : `Overview  [Compare]   ${shortcut}`,
      );
      return [
        title,
        ...Array.from(
          { length: Math.max(0, ...columns.map((c) => c.length)) },
          (_, i) => columns.map((c) => pad(c[i] ?? "", size)).join(" │ "),
        ),
      ];
    }
    if (!current) return [];
    const detail = preview(current, views, width);
    const shown = windowOf(all, index, Math.max(1, room - detail.length - 3));
    readers = shown.map((session) => ({
      session,
      live: session === current && session.status === "running",
    }));
    return [
      sectionRule(
        "Members",
        String(group.size),
        width,
        `[Overview]  Compare   ${shortcut}`,
      ),
      ...overviewTable(group, shown, current, width, now, views),
      "",
      ...detail,
    ];
  }

  function render(
    width: number,
    height: number,
    source: string,
    now: number,
    times: TimestampDisplay,
    primary: Primary,
    views: Views,
    controls?: {
      canStop: (s: MonitorSession) => boolean;
      message: (s: MonitorSession) => string | undefined;
    },
  ) {
    const f = terminalFrame(width, height);
    const message = controls?.message(group.summary);
    const notices = message ? wrapText(clean(message), f.inside) : [];
    const bodyRows = height - Number(f.framed) - 1;
    const lines = [
      rule("TAUBE MONITOR", clean(source), width),
      rule("Group details", clean(group.name), width, f.framed),
    ];
    const add = (line: string) =>
      lines.push(
        f.row(
          widthOf(line) <= f.inside ? line : clip(stripAnsi(line), f.inside),
        ),
      );
    for (const line of header(
      group,
      member(),
      width,
      height,
      now,
      views,
      times,
    ))
      add(clean(line));
    if (!compare) {
      const costRoom = bodyRows - lines.length - notices.length - 3;
      costRows(group, f.inside, costRoom).forEach(add);
    }
    const room = bodyRows - lines.length - notices.length;
    for (const line of content(f.inside, room, now, views, primary).slice(
      0,
      Math.max(0, room),
    ))
      add(line);
    while (lines.length < bodyRows - notices.length) add("");
    notices.slice(0, Math.max(0, bodyRows - lines.length)).forEach(add);
    if (f.framed) lines.push(f.bottom());
    lines.push(footer(width, primary, !!controls?.canStop(group.summary)));
    return lines
      .slice(0, height)
      .map((l) => pad(l, width))
      .join("\n");
  }
  function footer(width: number, primary: Primary, canStop: boolean) {
    const movement = compare
      ? `${primary("previousSession")}/${primary("nextSession")} member  ${primary("moveUp")}/${primary("moveDown")} scroll`
      : `${primary("moveUp")}/${primary("moveDown")} member`;
    const utilities =
      width >= 100 ? `  ${primary("help")} help  F2 settings` : "";
    const stop = canStop ? "  F3 Stop group" : "";
    return footerLine(
      `${primary("back")} back  ${movement}  ${primary("toggleDetails")} session  ${primary("switchView") || "Unbound"} view${stop}  ${primary("quit")} quit${utilities}`,
      width,
    );
  }
  return {
    key,
    render,
    member,
    session,
    step,
    select(index: number | undefined) {
      selected = index;
    },
    update(next: GroupEntry) {
      group = next;
    },
    get group() {
      return group;
    },
    get readers() {
      return readers;
    },
  };
}
