import { expect, test } from "bun:test";
import {
  createDashboard,
  listEntries,
  type MonitorSession,
  queuedCell,
  worktreeLabel,
} from "../src/dashboard.ts";
import { applyEvent, readEvents } from "../src/events.ts";
import { monitorKey, projectSession, sampleEvents } from "../src/monitor.ts";
import {
  commands,
  type DashboardOptions,
  presetNames,
  resolveMonitorConfig,
} from "../src/monitor-config.ts";
import { createSettingsEditor } from "../src/settings-editor.ts";
import { groupConversations } from "../src/turns.ts";

const now = Date.parse("2026-01-02T10:00:00Z");
const at = (secondsAgo: number) =>
  new Date(now - secondsAgo * 1000).toISOString();

function worktree(name: string, root: string) {
  return {
    path: `/work/catalog/.worktrees/${name}`,
    branch: `taube/${name}`,
    base: "a1b2c3d4e5f6",
    baseRef: "main",
    dirtyAtStart: false,
    rootSessionId: root,
    changesSeq: 1,
  };
}

type Member = {
  label: string;
  index: number;
  target: string;
  status: string;
  model: string;
  effort: string;
  group?: string;
  size?: number;
  dispatcher?: string;
  started?: number;
  finished?: number;
};

// A synthetic record as `taube sessions watch` writes it for a group member.
function member({
  label,
  index,
  target,
  status,
  model,
  effort,
  group = "cmp-parser",
  size = 4,
  dispatcher = "local",
  started = 185,
  finished,
}: Member) {
  const id = `${group}-${dispatcher}-${label}`;
  const selection = { model, effort };
  const queued = status === "queued";
  return {
    id,
    acpSessionId: queued ? undefined : `acp-${id}`,
    requestId: `${group}.${label}`,
    target,
    status,
    dispatcher,
    dispatcherProject: "/work/catalog",
    cwd: "/work/catalog",
    group: { id: group, label, index, size },
    worktree: worktree(`${group}.${label}`, id),
    queuedAt: at(started),
    queue: queued ? { position: 1 } : undefined,
    startedAt: at(started),
    finishedAt: finished === undefined ? undefined : at(finished),
    selection: queued
      ? { requested: selection }
      : { requested: selection, confirmed: selection },
  };
}

const parser = [
  member({
    label: "claude-2",
    index: 4,
    target: "claude",
    status: "queued",
    model: "example-live",
    effort: "high",
  }),
  member({
    label: "codex",
    index: 1,
    target: "codex",
    status: "completed",
    model: "example-pro",
    effort: "high",
    finished: 54,
  }),
  member({
    label: "grok",
    index: 3,
    target: "grok",
    status: "failed",
    model: "example-mini",
    effort: "low",
    finished: 137,
  }),
  member({
    label: "claude",
    index: 2,
    target: "claude",
    status: "running",
    model: "example-live",
    effort: "medium",
  }),
];
const docs = ["codex", "claude", "grok"].map((target, i) =>
  member({
    label: target,
    index: i + 1,
    target,
    status: "completed",
    model: "example-pro",
    effort: "medium",
    group: "cmp-docs",
    size: 3,
    started: 4800,
    finished: 4520,
  }),
);
const single = {
  id: "single-qa",
  acpSessionId: "acp-qa-02",
  requestId: "test-suite",
  target: "claude",
  status: "running",
  dispatcher: "local",
  cwd: "/work/catalog-tests",
  startedAt: at(6),
};

async function watched(records: object[]) {
  const lines = `${JSON.stringify({ type: "snapshot", sessions: records })}\n`;
  async function* input() {
    yield Buffer.from(lines);
  }
  const sessions = new Map<string, MonitorSession>();
  for await (const event of readEvents(input(), projectSession))
    applyEvent(sessions, event);
  return [...sessions.values()];
}

function screen(options: DashboardOptions = {}) {
  const ui = createDashboard({ dateTimeFormat: "en-US", ...options });
  return {
    ui,
    draw(sessions: MonitorSession[], width = 124, height = 30) {
      return Bun.stripANSI(ui.render(sessions, "Live", width, height, now));
    },
  };
}

const selected = (frame: string) =>
  frame.split("\n").find((line) => line.includes("› ")) ?? "";

test("draws a group row, indented member labels and the PROGRESS column", async () => {
  const sessions = await watched([...parser, ...docs, single]);
  const frame = screen().draw(sessions);
  const lines = frame.split("\n");
  const row = (text: string) => lines.find((line) => line.includes(text)) ?? "";
  expect(frame).toMatch(
    /NAME \/ MEMBER +HARNESS +STATUS +PROGRESS +DISPATCHER/,
  );
  expect(frame).toMatch(/Active sessions {2}2 .* 1 group · 1 session/);
  expect(row("∥ cmp-parser")).toMatch(
    /› ▾ ∥ cmp-parser +4 agents +● running +1\/4 done · 1 failed +local +.* 3m 5s +\/work\/catalog/,
  );
  // Members follow group.index, not the record order.
  const order = ["codex", "claude ", "grok", "claude-2"].map((label) =>
    lines.findIndex((line) => line.includes(`      ${label}`)),
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order[0]).toBe(lines.indexOf(row("∥ cmp-parser")) + 1);
  expect(row("      codex")).toMatch(
    /^│ {7}codex +codex +✓ completed +example-pro · high {5,}\S/,
  );
  const queued = sessions.find(({ group }) => group?.label === "claude-2");
  if (!queued) throw new Error("Missing queued member");
  const queuedRow = row("      claude-2");
  expect(queuedRow).toContain(queuedCell(queued));
  expect(queuedRow).toMatch(/◌ WAIT #1 +example-live · high {10,}3m 5s/);
  const wide = screen().draw(sessions, 160);
  expect(wide).toContain(worktreeLabel(queued) ?? "missing");
  expect(row("      grok")).toMatch(/! failed +example-mini · low/);
  expect(row("acp-qa-02")).toMatch(
    / {4}acp-qa-02 {2}test-suite +claude +● running +— +local/,
  );
  expect(row("∥ cmp-docs")).toMatch(
    /▸ ∥ cmp-docs +3 agents +✓ completed +3\/3 done +local/,
  );
  expect(frame).toMatch(/Finished sessions {2}1 .* 1 completed/);
  expect(frame).toContain("←/→ fold");
  expect(frame).toContain("w view: all");
});

test("keys groups by host, dispatcher and group ID and collapses a resume chain", async () => {
  const codex = parser[1];
  const records = [
    codex,
    { ...codex, id: "other-dispatcher", dispatcher: "review" },
    { ...codex, id: "other-host", host: "build-box" },
    {
      ...codex,
      id: "resumed",
      resumedFromSessionId: codex.id,
      status: "running",
      finishedAt: undefined,
    },
  ];
  const entries = listEntries(groupConversations(await watched(records)));
  const groups = entries.flatMap((entry) =>
    entry.kind === "group" ? [entry.group] : [],
  );
  expect(groups).toHaveLength(3);
  expect(entries.every((entry) => entry.kind === "group")).toBe(true);
  const local = groups.find(
    ({ summary }) => summary.dispatcher === "local" && !summary.host,
  );
  expect(local?.members.map(({ id }) => id)).toEqual(["resumed"]);
  expect(local?.members[0].conversationRunIds).toEqual([codex.id, "resumed"]);
  const frame = screen().draw(await watched(records));
  expect(frame.match(/∥ cmp-parser/g)).toHaveLength(3);
  // The resumed run replaces its original in the open, running group.
  expect(frame.match(/│ {7}codex /g)).toHaveLength(1);
});

test("records without a group field and older Taube records stay single sessions", async () => {
  const legacy = { ...parser[1], group: undefined, selection: undefined };
  const broken = {
    ...parser[2],
    group: { id: "cmp-parser", label: "grok", index: 0, size: 4 },
  };
  const sessions = await watched([legacy, broken, single]);
  expect(sessions.every(({ group }) => group === undefined)).toBe(true);
  expect(sessions.find(({ id }) => id === legacy.id)).not.toHaveProperty(
    "requestedModel",
  );
  const frame = screen().draw(sessions);
  expect(frame).toContain("ACP SESSION");
  expect(frame).not.toContain("PROGRESS");
  expect(frame).not.toContain("∥");
  expect(frame).not.toContain("fold");
  expect(frame).not.toContain("view:");
  expect(frame).toMatch(/Active sessions {2}1 /);
});

test("running and queued groups start open, finished groups folded", async () => {
  const waiting = parser.map((record) => ({
    ...record,
    group: { ...record.group, id: "cmp-wait" },
    id: `${record.id}-wait`,
    status: "queued",
    finishedAt: undefined,
  }));
  const frame = screen().draw(
    await watched([...parser, ...docs, ...waiting]),
    124,
    40,
  );
  expect(frame).toMatch(/▾ ∥ cmp-parser +4 agents +● running/);
  expect(frame).toMatch(/▾ ∥ cmp-wait +4 agents +◌ WAIT/);
  expect(frame).toMatch(/▸ ∥ cmp-docs/);
  expect(frame.match(/ {6}claude-2 /g)).toHaveLength(2);
});

test.each([...presetNames])(
  "%s folds with → and ←, selects the group from a member and opens member details",
  async (preset) => {
    const options = resolveMonitorConfig({ preset });
    const press = (
      ui: ReturnType<typeof createDashboard>,
      ...keys: string[]
    ) => {
      for (const key of keys) {
        const action = monitorKey(
          key.length === 1 ? key : undefined,
          key.length === 1 ? {} : { name: key },
          false,
          options.bindings,
        );
        if (action) ui.key(action);
      }
    };
    const [right, left] = preset === "vim" ? ["l", "h"] : ["right", "left"];
    const sessions = await watched([...docs]);
    const { ui, draw } = screen(options);
    expect(draw(sessions)).toMatch(/› ▸ ∥ cmp-docs/);
    expect(draw(sessions)).not.toContain("      claude");
    press(ui, right);
    expect(draw(sessions)).toMatch(/› ▾ ∥ cmp-docs/);
    expect(draw(sessions)).toContain("      claude");
    press(ui, "down");
    expect(selected(draw(sessions))).toMatch(/› {5}codex/);
    press(ui, left);
    expect(selected(draw(sessions))).toMatch(/› ▾ ∥ cmp-docs/);
    press(ui, left);
    expect(selected(draw(sessions))).toMatch(/› ▸ ∥ cmp-docs/);
    expect(draw(sessions)).not.toContain("      claude");
    ui.key("enter");
    expect(draw(sessions)).toContain("Group details");
    press(ui, left);
    press(ui, right, "down", "down", right);
    const details = draw(sessions);
    expect(details).toContain("Session details");
    expect(details).toContain(`acp-${docs[1].id}`);
    press(ui, left);
    expect(selected(draw(sessions))).toMatch(/› {5}claude/);
  },
);

test("a folded group counts as one row and a click toggles it", async () => {
  const sessions = await watched([...docs, single]);
  const { ui, draw } = screen();
  const frame = draw(sessions);
  expect(frame).toMatch(/Finished sessions {2}1 /);
  const y =
    frame.split("\n").findIndex((line) => line.includes("∥ cmp-docs")) + 1;
  ui.mouse({ kind: "click", x: 8, y });
  expect(draw(sessions)).toMatch(/› ▾ ∥ cmp-docs/);
  ui.mouse({ kind: "click", x: 8, y });
  expect(draw(sessions)).toMatch(/› ▸ ∥ cmp-docs/);
});

test("w switches the view, and search and filters cover groups", async () => {
  const sessions = await watched([...parser, ...docs, single]);
  const { ui, draw } = screen();
  ui.key("viewFilter");
  let frame = draw(sessions);
  expect(frame).toContain("View groups only");
  expect(frame).toContain("w view: groups");
  expect(frame).toContain("7/8 visible");
  expect(frame).toContain("∥ cmp-parser");
  expect(frame).not.toContain("acp-qa-02");
  ui.key("viewFilter");
  frame = draw(sessions);
  expect(frame).toContain("View single sessions");
  expect(frame).toContain("1/8 visible");
  expect(frame).not.toContain("∥");
  ui.key("viewFilter");
  expect(draw(sessions)).not.toContain("View ");

  // Search matches a member label and shows the group with that member.
  ui.key("/");
  for (const char of "claude-2") ui.key(char);
  ui.key("enter");
  frame = draw(sessions);
  expect(frame).toContain("1/8 visible");
  expect(frame).toMatch(
    /▾ ∥ cmp-parser +4 agents +● running +1\/4 done · 1 failed/,
  );
  expect(frame).toMatch(/› {5}claude-2 +claude/);
  expect(frame).not.toContain("      codex");
  ui.key("c");

  // A group name matches every member, also of a finished group.
  ui.key("/");
  for (const char of "cmp-docs") ui.key(char);
  ui.key("enter");
  frame = draw(sessions);
  expect(frame).toContain("3/8 visible");
  expect(frame).toMatch(/▾ ∥ cmp-docs/);
  ui.key("c");

  // The status filter keeps a group with matching members only.
  ui.key("f");
  ui.key("f");
  ui.key("f");
  frame = draw(sessions);
  expect(frame).toContain("Status failed");
  expect(frame).toContain("      grok");
  expect(frame).not.toContain("      codex");
  expect(frame).not.toContain("acp-qa-02");
  ui.key("c");
  expect(draw(sessions)).not.toContain("visible");
});

test.each([...presetNames])(
  "%s binds w to the list-only view filter",
  async (preset) => {
    const options = resolveMonitorConfig({ preset });
    expect(options.bindings.byAction.viewFilter).toEqual(["w"]);
    expect(monitorKey("w", {}, false, options.bindings)).toBe("viewFilter");
    const sessions = await watched([...parser, single]);
    const { ui, draw } = screen(options);
    draw(sessions);
    for (let row = 0; row < 5; row++) ui.key("down");
    ui.key("right");
    const details = draw(sessions);
    expect(details).toContain("Session details");
    ui.key("viewFilter");
    expect(draw(sessions)).toBe(details);
    ui.key("?");
    expect(draw(sessions, 124, 60)).toMatch(/w +Switch view: all rows/);
    expect(draw(sessions, 124, 60)).toContain("unfold a group");
    const editor = createSettingsEditor({ preset });
    editor.key("Tab");
    editor.key("Tab");
    const settings = Bun.stripANSI(editor.render(72, 50));
    expect(settings).toMatch(/View: all, groups, single +w/);
    expect(settings).toMatch(/Open details \/ unfold group +/);
    expect(settings).toMatch(/Back \/ fold group +/);
  },
);

test.each([...presetNames])(
  "%s leaves viewFilter unbound when w already has another action",
  async (preset) => {
    const draft = { preset, bindings: { quit: "w" } };
    const options = resolveMonitorConfig(draft);
    expect(options.bindings.byAction.viewFilter).toEqual([]);
    expect(monitorKey("w", {}, false, options.bindings)).toBe("quit");
    const sessions = await watched([...parser, single]);
    const { ui, draw } = screen(options);
    expect(draw(sessions)).not.toContain("view:");
    ui.key("?");
    expect(draw(sessions, 124, 60)).toMatch(/Unbound +Switch view/);
    const editor = createSettingsEditor(draft);
    editor.key("Tab");
    editor.key("Tab");
    expect(Bun.stripANSI(editor.render(72, 50))).toMatch(
      /View: all, groups, single +\(no keys\)/,
    );
    for (const action of Object.keys(commands)) {
      if (action === "viewFilter") break;
      editor.key("Down");
    }
    editor.key("Enter");
    editor.key("Enter");
    editor.key("v");
    expect(editor.key("Ctrl+s")).toBe("save");
    const saved = resolveMonitorConfig(editor.draft());
    expect(saved.bindings.byAction.viewFilter).toEqual(["v"]);
    expect(saved.bindings.byAction.quit).toEqual(["w"]);
  },
);

test("the demo has a running and a completed synthetic group", async () => {
  const abort = new AbortController();
  const events = readEvents(sampleEvents(abort.signal), projectSession, {
    unknownTypes: "skip",
  });
  try {
    const { value } = await events.next();
    if (value?.type !== "snapshot") throw new Error("Missing demo snapshot");
    const sessions = new Map<string, MonitorSession>();
    applyEvent(sessions, value);
    const groups = listEntries([...sessions.values()]).flatMap((entry) =>
      entry.kind === "group" ? [entry.group] : [],
    );
    const statuses = Object.fromEntries(
      groups.map(({ name, summary, members }) => [
        name,
        [summary.status, members.map(({ status }) => status)],
      ]),
    );
    expect(statuses).toEqual({
      "cmp-parser": ["running", ["completed", "running", "failed", "queued"]],
      "cmp-docs": ["completed", ["completed", "completed", "completed"]],
    });
  } finally {
    abort.abort();
    await events.return(undefined);
  }
});

test("groups fit narrow and wide terminals", async () => {
  const sessions = await watched([...parser, ...docs, single]);
  for (const width of [40, 60, 80, 100, 160]) {
    const frame = screen().draw(sessions, width, 24);
    for (const line of frame.split("\n"))
      expect(Bun.stringWidth(line)).toBeLessThanOrEqual(width);
    expect(frame).toContain("∥ cmp");
  }
});

test("a queued resume replaces its member before ACP admission", async () => {
  const pair = docs.slice(0, 2).map((record) => ({
    ...record,
    group: { ...record.group, size: 2 },
  }));
  const resume = {
    ...pair[0],
    id: "resume-queued",
    acpSessionId: null,
    resumedFromSessionId: pair[0].id,
    status: "queued",
    queuedAt: at(5),
    queue: { position: 1 },
    finishedAt: undefined,
  };
  const sessions = await watched([...pair, resume]);
  const [entry] = listEntries(groupConversations(sessions));
  if (entry?.kind !== "group") throw new Error("Missing group");
  expect(entry.group.members.map(({ id }) => id)).toEqual([
    "resume-queued",
    pair[1].id,
  ]);
  expect(entry.group.members[0].conversationRunIds).toEqual([
    pair[0].id,
    "resume-queued",
  ]);
  const frame = screen().draw(sessions);
  expect(frame).toMatch(/∥ cmp-docs +2 agents +◌ WAIT +1\/2 done/);
  expect(frame.match(/│ {7}codex /g)).toHaveLength(1);
});

test("the group row shows the shared project, not one member's checkout", async () => {
  const checkouts = docs.map((record, i) => ({
    ...record,
    id: `checkout-${i}`,
    cwd: `/work/catalog/.worktrees/m${i}`,
    worktree: undefined,
  }));
  const [entry] = listEntries(await watched(checkouts));
  if (entry?.kind !== "group") throw new Error("Missing group");
  expect(entry.group.summary.cwd).toBe("/work/catalog");
  const { ui, draw } = screen();
  draw(await watched(checkouts));
  ui.key("right");
  const frame = draw(await watched(checkouts), 160);
  expect(frame).toMatch(/▾ ∥ cmp-docs .* \/work\/catalog +│/);
  expect(frame).toMatch(/ {7}codex .*\/\.worktrees\/m0 +│/);
  // A dispatch whose members share one directory keeps showing it.
  const shared = listEntries(await watched(docs));
  expect(shared[0].kind === "group" && shared[0].group.summary.cwd).toBe(
    "/work/catalog",
  );
});

test("the demo keeps member worktree suffixes and full progress at 124 columns", async () => {
  const abort = new AbortController();
  const events = readEvents(sampleEvents(abort.signal), projectSession, {
    unknownTypes: "skip",
  });
  try {
    const { value } = await events.next();
    if (value?.type !== "snapshot") throw new Error("Missing demo snapshot");
    const sessions = new Map<string, MonitorSession>();
    applyEvent(sessions, value);
    const frame = screen().draw([...sessions.values()], 124, 30);
    const rows = frame.split("\n").filter((line) => /^│ {7}\S.*⑂/.test(line));
    expect(rows).toHaveLength(4);
    const cells = rows.map((line) => line.match(/⑂ \S+(?= +│$)/)?.[0]);
    expect(cells.map((cell) => cell?.split(".").at(-1))).toEqual([
      "codex",
      "claude",
      "grok",
      "claude-2",
    ]);
    expect(frame).toContain("example-live · medium ");
  } finally {
    abort.abort();
    await events.return(undefined);
  }
});

test("only members that wait now set a queued group's place in the queue", async () => {
  const wait = (group: string, label: string, index: number, queued: number) =>
    member({
      label,
      index,
      target: "claude",
      status: "queued",
      model: "example-live",
      effort: "high",
      group,
      size: 2,
      started: queued,
    });
  const admitted = {
    ...member({
      label: "codex",
      index: 1,
      target: "codex",
      status: "completed",
      model: "example-pro",
      effort: "high",
      group: "cmp-late",
      size: 2,
      started: 1800,
      finished: 1500,
    }),
    queuedAt: at(1800),
  };
  const late = wait("cmp-late", "claude", 2, 600);
  const early = wait("cmp-early", "claude", 1, 1200);
  const entries = listEntries(await watched([admitted, late, early]));
  expect(
    entries.map((entry) => entry.kind === "group" && entry.group.name),
  ).toEqual(["cmp-early", "cmp-late"]);
  const [, latest] = entries;
  if (latest?.kind !== "group") throw new Error("Missing group");
  expect(latest.group.summary.queuedAt).toBe(at(600));
});

test("a running retry stays the member when an earlier resume expired", async () => {
  const source = member({
    label: "codex",
    index: 1,
    target: "codex",
    status: "completed",
    model: "example-pro",
    effort: "high",
    group: "review",
    size: 2,
    started: 600,
    finished: 400,
  });
  const sibling = member({
    label: "claude",
    index: 2,
    target: "claude",
    status: "completed",
    model: "example-live",
    effort: "high",
    group: "review",
    size: 2,
    started: 600,
    finished: 300,
  });
  // The expired attempt never got an ACP ID, so Taube allowed a retry.
  const expired = {
    ...source,
    id: "expired",
    acpSessionId: null,
    resumedFromSessionId: source.id,
    status: "failed",
    queuedAt: at(300),
    startedAt: at(300),
    finishedAt: at(240),
  };
  const retry = {
    ...source,
    id: "retry",
    resumedFromSessionId: source.id,
    status: "running",
    queuedAt: at(120),
    startedAt: at(120),
    finishedAt: undefined,
  };
  const sessions = await watched([source, expired, retry, sibling]);
  const { ui, draw } = screen();
  const frame = draw(sessions);
  const [activePart] = frame.split("Finished sessions");
  expect(activePart).toMatch(/▾ ∥ review +2 agents +● running +1\/2 done/);
  ui.key("down");
  expect(selected(draw(sessions))).toMatch(/› {5}codex +codex +● running/);
  ui.key("right");
  draw(sessions);
  expect(ui.inspectedSessionId()).toBe("retry");
});

test("only member rows keep the end of a clipped worktree name", async () => {
  const standalone = ["api", "web"].map((name, i) => ({
    ...single,
    id: `single-${name}`,
    acpSessionId: `acp-${name}`,
    worktree: worktree(`${name}-parser-refactor`, `single-${name}`),
    startedAt: at(10 + i),
  }));
  const plain = screen().draw(await watched(standalone), 100);
  expect(plain).toContain("⑂ api-parser-re");
  expect(plain).toContain("⑂ web-parser-re");
  expect(plain).not.toContain("⑂ …");
  const mixed = screen().draw(await watched([...standalone, ...parser]), 100);
  expect(mixed).toMatch(/⑂ api-parser-\S*/);
  expect(mixed).toMatch(/⑂ web-parser-\S*/);
  expect(mixed).toMatch(/ {7}codex .*⑂ …\S*\.codex +│/);
});

test("a resume that times out in the queue stays the failed member", async () => {
  const pair = docs.slice(0, 2).map((record) => ({
    ...record,
    group: { ...record.group, size: 2 },
  }));
  const waiting = {
    ...pair[0],
    id: "expired",
    acpSessionId: null,
    resumedFromSessionId: pair[0].id,
    status: "queued",
    queuedAt: at(60),
    queue: { position: 1 },
    startedAt: at(60),
    finishedAt: undefined,
  };
  const { ui, draw } = screen();
  const queued = draw(await watched([...pair, waiting]));
  expect(queued).toMatch(/▾ ∥ cmp-docs +2 agents +◌ WAIT +1\/2 done/);
  const timedOut = await watched([
    ...pair,
    { ...waiting, status: "failed", queue: undefined, finishedAt: at(1) },
  ]);
  const frame = draw(timedOut);
  expect(frame).toMatch(
    /∥ cmp-docs +2 agents +✓ completed +1\/2 done · 1 failed/,
  );
  ui.key("right");
  ui.key("down");
  expect(selected(draw(timedOut))).toMatch(/› {5}codex +codex +! failed/);
  ui.key("right");
  draw(timedOut);
  expect(ui.inspectedSessionId()).toBe("expired");
});

function retryTree(followupStatus: "running" | "completed") {
  const source = member({
    label: "codex",
    index: 1,
    target: "codex",
    status: "completed",
    model: "example-pro",
    effort: "high",
    group: "review",
    size: 2,
    started: 600,
    finished: 400,
  });
  const sibling = member({
    label: "claude",
    index: 2,
    target: "claude",
    status: "completed",
    model: "example-live",
    effort: "high",
    group: "review",
    size: 2,
    started: 600,
    finished: 300,
  });
  const resume = (
    id: string,
    from: string,
    status: string,
    started: number,
  ) => ({
    ...source,
    id,
    resumedFromSessionId: from,
    status,
    queuedAt: at(started),
    startedAt: at(started),
    finishedAt: status === "running" ? undefined : at(started - 50),
  });
  return [
    source,
    sibling,
    { ...resume("expired", source.id, "failed", 350), acpSessionId: null },
    resume("retry", source.id, "completed", 300),
    resume("followup", "retry", followupStatus, 200),
  ];
}

test("the continuation of a successful retry is the member while it runs", async () => {
  const sessions = await watched(retryTree("running"));
  const { ui, draw } = screen();
  const [activePart] = draw(sessions).split("Finished sessions");
  expect(activePart).toMatch(/▾ ∥ review +2 agents +● running +1\/2 done +/);
  ui.key("down");
  expect(selected(draw(sessions))).toMatch(/› {5}codex +codex +● running/);
  ui.key("right");
  draw(sessions);
  expect(ui.inspectedSessionId()).toBe("followup");
});

test("the completed continuation of a retry counts as done, not failed", async () => {
  const sessions = await watched(retryTree("completed"));
  const [entry] = listEntries(sessions);
  if (entry?.kind !== "group") throw new Error("Missing group");
  const [first] = entry.group.members;
  expect(first.id).toBe("followup");
  expect([...(first.conversationRunIds ?? [])].sort()).toEqual(
    [retryTree("completed")[0].id, "expired", "followup", "retry"].sort(),
  );
  const { ui, draw } = screen();
  const frame = draw(sessions);
  expect(frame).toMatch(/∥ review +2 agents +✓ completed +2\/2 done +local/);
  expect(frame).not.toContain("failed");
  ui.key("right");
  ui.key("down");
  ui.key("right");
  draw(sessions);
  expect(ui.inspectedSessionId()).toBe("followup");
});

test("a queued continuation keeps the alias of the named resume it follows", async () => {
  const pair = docs.slice(0, 2).map((record) => ({
    ...record,
    group: { ...record.group, size: 2 },
  }));
  const source = { ...pair[0], requestId: "review.first" };
  const named = {
    ...source,
    id: "named",
    requestId: "audit-fix",
    resumedFromSessionId: source.id,
    startedAt: at(300),
    finishedAt: at(200),
  };
  const waiting = {
    ...source,
    id: "waiting",
    acpSessionId: null,
    requestId: undefined,
    resumedFromSessionId: "named",
    status: "queued",
    queuedAt: at(60),
    queue: { position: 1 },
    startedAt: at(60),
    finishedAt: undefined,
  };
  const sessions = await watched([source, named, waiting, pair[1]]);
  const { ui, draw } = screen();
  draw(sessions);
  ui.key("/");
  for (const char of "audit-fix") ui.key(char);
  ui.key("enter");
  const frame = draw(sessions);
  expect(frame).toContain("1/2 visible");
  expect(frame).toMatch(/ {5}codex +codex +◌ WAIT/);
});

test.each([...presetNames])(
  "%s supports switching group views and yields an occupied t in help and settings",
  async (preset) => {
    const sessions = await watched(parser);
    for (const occupied of [false, true]) {
      const draft = { preset, bindings: occupied ? { quit: "t" } : {} };
      const options = resolveMonitorConfig(draft);
      expect(options.bindings.byAction.switchView).toEqual(
        occupied ? [] : ["t"],
      );
      const { ui, draw } = screen(options);
      draw(sessions);
      ui.key("right");
      expect(draw(sessions)).toContain("Group details");
      ui.key("?");
      expect(draw(sessions, 124, 60)).toContain("Switch group details");
      expect(draw(sessions, 124, 60)).toMatch(
        occupied ? /Unbound +Switch group/ : / t +Switch group/,
      );
      const editor = createSettingsEditor(draft);
      editor.key("Tab");
      editor.key("Tab");
      expect(Bun.stripANSI(editor.render(72, 50))).toMatch(
        occupied ? /Switch view +\(no keys\)/ : /Switch view +t /,
      );
    }
    expect(
      resolveMonitorConfig({
        preset,
        bindings: { switchView: "v" },
      }).bindings.byKey.get("v"),
    ).toBe("switchView");
  },
);

test("eight members scroll in overview and compare, retain selection across resizes and session details", async () => {
  const sessions = await watched(
    Array.from({ length: 8 }, (_, i) => ({
      ...parser[3],
      id: `run-${i}`,
      acpSessionId: `acp-${i}`,
      group: { id: "review", label: `member-${i}`, index: i + 1, size: 8 },
      worktree: null,
    })),
  );
  const { ui, draw } = screen();
  draw(sessions);
  ui.key("enter");
  for (let i = 0; i < 7; i++) ui.key("down");
  const overview = draw(sessions, 124, 15);
  expect(overview).toContain("› member-7");
  expect(overview).not.toContain("member-0");
  expect(overview).not.toMatch(/WORKTREE|Changes/);
  expect(overview).toContain("Directory /work/catalog");
  expect(
    ui
      .groupReaders()
      .filter((r) => r.live)
      .map((r) => r.session.id),
  ).toEqual(["run-7"]);
  ui.key("switchView");
  const wide = draw(sessions);
  expect(wide).toContain("3 of 8 side by side");
  expect(wide).toContain("╔ member-7");
  expect(wide).not.toContain("member-0");
  expect(ui.groupReaders().map((r) => r.session.id)).toEqual([
    "run-5",
    "run-6",
    "run-7",
  ]);
  ui.key("previoussession");
  const narrow = draw(sessions, 78, 20);
  expect(narrow).toContain("[member-6]");
  expect(ui.groupReaders().map((r) => r.session.id)).toEqual(["run-6"]);
  ui.key("enter");
  expect(draw(sessions)).toContain("Session details");
  expect(ui.inspectedSessionId()).toBe("run-6");
  expect(ui.groupReaders()).toEqual([]);
  ui.key("left");
  expect(draw(sessions)).toContain("╔ member-6");
  ui.key("left");
  expect(draw(sessions)).toContain("Active sessions");
  expect(ui.groupReaders()).toEqual([]);
});

test("group details use confirmed model, modes, watch context and live turn contents", async () => {
  const sessions = await watched(
    parser.map((s) => ({
      ...s,
      reportedModel: "reported",
      contextWindow: { used: 1234, size: 9000 },
      sessionMode: { requested: "edit", applied: "safe" },
    })),
  );
  const running = sessions.find((s) => s.status === "running");
  if (!running) throw new Error("Missing running member");
  const turn = {
    number: 1,
    startedAt: at(2),
    finishedAt: null,
    status: "running",
    stopReason: null,
    prompt: "Brief first line\nHidden brief",
    response: Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"),
    events: [
      {
        type: "tool" as const,
        toolCallId: "one",
        kind: "read",
        title: "Read parser",
        status: "in_progress",
        startedAt: at(1),
        finishedAt: null,
      },
    ],
  };
  const views = new Map([
    [
      running.id,
      { sessionId: running.id, kind: "ready" as const, turns: [turn] },
    ],
  ]);
  const ui = createDashboard();
  const draw = (w = 124, h = 24) =>
    Bun.stripANSI(
      ui.render(sessions, "Live", w, h, now, undefined, true, undefined, views),
    );
  draw();
  ui.key("enter");
  ui.key("down");
  const overview = draw();
  expect(overview).toContain("Requested edit · Applied safe");
  expect(overview).toContain("Brief  Brief first line");
  expect(overview).not.toContain("Hidden brief");
  expect(overview).toMatch(
    /example-live +medium +● running +3m 5s +1,234 +1 +—/,
  );
  expect(overview).toContain("Now  Read parser");
  ui.key("switchView");
  ui.key("down");
  const narrow = draw(78, 20);
  expect(narrow).toContain("✓ [●] ✗ ◌");
  expect(narrow).toContain("claude-2 queued");
  expect(narrow).toContain("line 1");
  expect(narrow).not.toContain("line 0");
  views.set(running.id, {
    sessionId: running.id,
    kind: "ready",
    turns: [
      { ...turn, response: turn.response.replace("line 1", "new result") },
    ],
  });
  expect(draw(78, 20)).toContain("new result");
  ui.key("nextsession");
  expect(draw(78, 20)).toContain("[grok]");
  ui.key("nextsession");
  expect(draw(78, 20)).toContain("[grok]");
});
