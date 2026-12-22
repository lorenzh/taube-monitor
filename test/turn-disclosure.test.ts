import { expect, test } from "bun:test";
import { createDashboard } from "../src/dashboard.ts";
import {
  type DashboardOptions,
  resolveMonitorConfig,
} from "../src/monitor-config.ts";
import type { MonitorSession } from "../src/state/session.ts";
import { paint } from "../src/terminal-chrome.ts";
import { timelineLayout } from "../src/timeline.ts";
import type { Transcript, Turn } from "../src/turns.ts";

const now = new Date(2026, 11, 3, 17).getTime();
const startedAt = new Date(2026, 11, 3, 16, 32).toISOString();

const session: MonitorSession = {
  id: "catalog-review",
  status: "running",
  target: "test",
};

function transcript(prompts: string[], sessionId = session.id) {
  const turns: Turn[] = prompts.map((prompt, index) => ({
    number: index + 1,
    startedAt,
    finishedAt: null,
    status: "completed",
    stopReason: null,
    prompt,
    response: `Answer to turn ${index + 1}.`,
  }));
  return { kind: "ready", sessionId, turns } satisfies Transcript;
}

function inspector(initial: Transcript, options?: DashboardOptions) {
  const ui = createDashboard({ dateTimeFormat: "de-DE", ...options });
  const draw = (width = 96, height = 68, view = initial, time = now) =>
    Bun.stripANSI(
      ui.render(
        [{ ...session, id: view.sessionId }],
        "Offline",
        width,
        height,
        time,
        view,
      ),
    );
  draw();
  ui.key("enter");
  draw();
  return { ui, draw };
}

const prompts = [
  "First request.\nFirst detail.",
  "Second request.",
  "Third request.",
];
const numberedLines = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, i) => `${prefix} [${i + 1}]`);

test.each(["default", "vim", "emacs"])("timeline controls in %s", (preset) => {
  const options = resolveMonitorConfig({ preset });
  const view = transcript([
    "First\n2\n3\nfirst-tail",
    "Middle",
    "Last\n2\n3\nlast-tail",
  ]);
  const { ui, draw } = inspector(view, options);
  const press = (key: string) => {
    ui.key(options.bindings.byKey.get(key) ?? "");
    return draw();
  };
  expect(draw()).toContain("┃ › First");
  expect(draw()).not.toContain("Message 1");
  expect(draw()).toContain("(+1 lines)");
  expect(press("Space")).toContain("last-tail");
  press("Space");
  press("Up");
  expect(press("Space")).toContain("first-tail");
  expect(press("Enter")).not.toContain("first-tail");
  press("Down");
  expect(press("p")).toContain("last-tail");
  press("Up");
  expect(press("Enter")).toContain("first-tail");
  press("Tab"); // short middle message is a jump destination
  expect(press("Enter")).toContain("first-tail");
  press("Shift+Tab");
  expect(press("Enter")).not.toContain("first-tail");
  const y =
    draw()
      .split("\n")
      .findIndex((line) => line.includes("┃ › First")) + 1;
  ui.mouse({ kind: "click", x: 7, y });
  expect(draw()).toContain("first-tail");
});

test.each([
  ["up", "down"],
  ["k", "j"],
])("at timeline edges %s and %s scroll one line per press", (up, down) => {
  for (const prompts of [[], ["Only request\n2\n3\nlast detail"]]) {
    const view = transcript(prompts);
    const ui = createDashboard();
    const draw = () =>
      Bun.stripANSI(ui.render([session], "Offline", 96, 12, now, view));
    draw();
    ui.key("enter");
    const bottom = draw();
    ui.key("home");
    const top = draw();
    expect(top).not.toBe(bottom);

    // Record each one-line wheel position, including the focus marker.
    const frames = [top];
    while (frames.at(-1) !== bottom && frames.length < 100) {
      ui.mouse({ kind: "wheelDown", x: 4, y: 4 });
      frames.push(draw());
    }
    expect(frames.at(-1)).toBe(bottom);
    for (const expected of frames.slice(0, -1).reverse()) {
      ui.key(up);
      expect(draw()).toBe(expected);
    }
    ui.key(up);
    expect(draw()).toBe(top);
    for (const expected of frames.slice(1)) {
      ui.key(down);
      expect(draw()).toBe(expected);
    }
    ui.key(down);
    expect(draw()).toBe(bottom);
  }
});

test("earlier turn growth and follow-up delivery do not displace a later answer", () => {
  const view = transcript(prompts);
  view.turns[2].response = numberedLines(80, "Result").join("\n");
  const { ui, draw } = inspector(view);
  ui.key("tab");
  ui.key("enter");
  const page = (v: Transcript) => draw(42, 13, v);
  page(view);
  ui.key("end");
  page(view);
  ui.key("pageup");
  const before = page(view);
  expect(before).toContain("Result [");
  const updated = structuredClone(view);
  updated.turns[0].response += "\nMore information.".repeat(15);
  expect(
    page({
      ...updated,
      messages: [{ messageId: "queued", status: "queued", turnNumber: null }],
    }),
  ).toBe(before);
  ui.mouse({ kind: "wheelDown", x: 5, y: 5 });
  expect(page(updated)).not.toBe(before);
  expect(draw(96, 150, updated)).toContain("┃ › First request.");
});

test("collapsed preview fits three rows while the open prompt retains Unicode and newlines", () => {
  const prompt = "界👩‍💻e\u0301".repeat(30);
  const { ui, draw } = inspector(
    transcript([`${prompt}\nLast detail.`, "Next"]),
  );
  const narrow = draw(45, 90);
  expect(narrow.split("\n").filter((line) => line.includes("界"))).toHaveLength(
    3,
  );
  expect(narrow).not.toContain("Last detail.");
  ui.key("up");
  ui.key("enter");
  const open = draw(45, 90);
  expect(
    open
      .split("\n")
      .filter((line) => /界|👩/u.test(line))
      .map((line) =>
        line
          .slice(2, -2)
          .replace(/^┃ [› ] /u, "")
          .trim(),
      )
      .join(""),
  ).toBe(prompt);
  expect(open).toContain("Last detail.");
  expect(open.split("\n").every((line) => Bun.stringWidth(line) === 45)).toBe(
    true,
  );
});

test("follows live answers at the end and offers a centered jump otherwise", () => {
  const growing = (lines: number) => {
    const view = transcript(["Watch the answer."]);
    view.turns[0].status = "running";
    view.turns[0].events = [
      {
        type: "text",
        at: startedAt,
        text: numberedLines(lines, "Stream").join("\n"),
      },
    ];
    return view;
  };
  const { ui, draw } = inspector(growing(40));
  const frame = (lines: number) => draw(60, 20, growing(lines));
  const jump = / ⇧↓ latest /u;
  // Reopen at this terminal size so no resize changes the viewport.
  ui.key("left");
  frame(40);
  ui.key("enter");
  expect(frame(40)).toContain("Stream [40]");
  expect(frame(41)).not.toMatch(jump);
  // At the end, new text scrolls into view on its own.
  expect(frame(45)).toContain("Stream [45]");
  expect(frame(60)).toContain("Stream [60]");
  // Scrolling up stops following until the reader returns to the end.
  ui.key("pageup");
  const reading = frame(61);
  expect(reading).not.toContain("Stream [61]");
  expect(reading).toMatch(jump);
  const row = reading.split("\n").find((line) => jump.test(line)) ?? "";
  const inner = row.slice(1, -1);
  const left = inner.indexOf("⇧") - 1;
  const right = inner.length - left - " ⇧↓ latest ".length;
  expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
  ui.key("end");
  expect(frame(62)).toContain("Stream [62]");
  // A click on the hint jumps like the key.
  ui.key("pageup");
  const rows = frame(62).split("\n");
  const y = rows.findIndex((line) => jump.test(line));
  const x = rows[y].indexOf("⇧") + 1;
  ui.mouse({ kind: "click", x: x - 5, y: y + 1 });
  expect(frame(62)).toMatch(jump);
  ui.mouse({ kind: "click", x, y: y + 1 });
  expect(frame(62)).not.toMatch(jump);
  expect(frame(62)).toContain("Stream [62]");
  ui.mouse({ kind: "wheelUp", x: 4, y: 4 });
  expect(frame(62)).toMatch(jump);
  ui.mouse({ kind: "wheelDown", x: 4, y: 4 });
  expect(frame(62)).not.toMatch(jump);
  expect(frame(63)).toContain("Stream [63]");
});

test("colors the jump key like the footer shortcuts", () => {
  const saved = process.env.NO_COLOR;
  delete process.env.NO_COLOR;
  try {
    const view = transcript(["Watch."]);
    view.turns[0].response = numberedLines(40, "Stream").join("\n");
    const ui = createDashboard();
    const draw = () =>
      ui.render(
        [{ ...session, id: view.sessionId }],
        "Offline",
        60,
        20,
        now,
        view,
      );
    draw();
    ui.key("enter");
    draw();
    ui.key("home");
    const row =
      draw()
        .split("\n")
        .find((line) => Bun.stripANSI(line).includes("⇧↓ latest")) ?? "";
    expect(row).toContain(` ${paint("⇧↓", "shortcut")} latest`);
  } finally {
    if (saved === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = saved;
  }
});

test("opens and reopens at the latest event, with facts only below a hidden header", () => {
  const view = transcript([
    ...numberedLines(18, "Request"),
    "Last request\n2\n3\nlast-tail",
  ]);
  const selected = {
    ...session,
    target: "codex",
    model: "example-live",
    effort: "medium",
    contextWindow: { used: 14336, size: 131072 },
  };
  const ui = createDashboard();
  const draw = (width = 96, history: Transcript | undefined = view) =>
    Bun.stripANSI(
      ui.render([selected], "Offline", width, 20, now, history),
    ).split("\n");
  draw();
  ui.key("enter");
  draw(96, { kind: "loading", sessionId: session.id });
  const end = draw();
  expect(end.at(-5)).toContain("─");
  expect(end.at(-4)).toMatch(/^├─+┤$/);
  expect(end.at(-3)?.trim()).toMatch(
    /^│ codex │ example-live │ medium │ running │ 11% {2}━┄{5} {2}14,336 \/ 131,072 +│$/,
  );
  expect(end.at(-2)).toMatch(/^╰─+╯$/);
  expect(end.at(-1)).toContain("back");
  expect(end.join("\n")).toContain("Answer to turn 19.");
  ui.key("enter");
  expect(draw().join("\n")).toContain("last-tail");
  ui.key("home");
  const home = draw();
  expect(home.join("\n")).toContain("Context");
  expect(home.at(-1)).toBe(end.at(-1));
  expect(home.join("\n")).not.toContain("codex │ example-live");
  ui.mouse({ kind: "wheelDown", x: 4, y: 4 });
  const partial = draw().join("\n");
  expect(partial).not.toContain("Context");
  expect(partial).toContain("Session / run");
  expect(partial).not.toContain("codex │ example-live");
  ui.key("left");
  draw();
  ui.key("enter");
  expect(draw()).toEqual(end);
  for (const [width, facts] of [
    [60, "codex │ example-live │ medium │ running │ 11%  ━┄┄┄┄┄"],
    [50, "codex │ example-live │ medium │ running │ 11%"],
    [40, "codex │ example-live │ medium │ 11%"],
    [30, "cod… │ exam… │ medi… │ 11%"],
  ] as const) {
    ui.key("end");
    const rows = draw(width);
    expect(rows.at(-3)?.slice(2, -2).trim()).toBe(facts);
    expect(rows.every((row) => Bun.stringWidth(row) === width)).toBe(true);
  }
});

test("ordered timeline blocks, times, tool intervals and fallback", () => {
  const view = transcript(["First message", "Legacy message"]);
  const t = view.turns[0];
  const at = (s: number) =>
    new Date(Date.parse(startedAt) + s * 1000).toISOString();
  const tool = {
    type: "tool",
    toolCallId: "one",
    startedAt: at(2),
    finishedAt: at(10),
    status: "completed",
    kind: "read",
    title: "catalog.ts",
  } as const;
  t.events = [
    {
      type: "selection",
      at: at(-1),
      model: { from: "small", to: "large" },
      effort: { from: "medium", to: "high" },
    },
    { type: "text", at: at(-5), text: "Before calls" },
    tool,
    {
      ...tool,
      toolCallId: "two",
      startedAt: at(3),
      finishedAt: at(9),
      status: "failed",
    },
    {
      type: "permission",
      requestId: "permit",
      at: at(5),
      description: "run tests",
      outcome: "expired",
      decidedBy: "expiry",
    },
    { ...tool, toolCallId: "three", finishedAt: null, status: "pending" },
    { type: "text", at: at(14), text: "After calls" },
  ];
  t.finishedAt = at(16);
  t.omittedEvents = 8;
  const { ui, draw } = inspector(view);
  const frame = draw(100, 120);
  const expected = [
    "◆ Model small → large",
    "◆ Effort medium → high",
    "┃ › First message",
    "Before calls",
    "▸ 2 tool calls · 1 ✓ 1 ✗ · 8s",
    "⚑ Permission · run tests · denied (expired)",
    "1 – interrupted",
    "After calls",
    "8 events omitted",
    "✓ completed · 16s",
    "────────",
    "┃ › Legacy message",
    "Answer to turn 2.",
  ];
  let pos = 0;
  for (const label of expected) {
    const i = frame.indexOf(label, pos);
    expect(i).toBeGreaterThanOrEqual(pos);
    pos = i + label.length;
  }
  expect(frame).not.toContain("Answer to turn 1.");
  expect(frame).toMatch(
    /16:32:00 +│\n│ ┃ › Legacy message +│\n│ +│\n│ 16:32:00 +│\n│ Answer to turn 2/,
  );
  expect(frame).toMatch(/16:31:55 +│\n│ Before calls/);
  expect(frame).toMatch(/16:32:02 +│\n│ ▸ 2 tool calls/);
  // The permission block between the tool groups is focusable too.
  ui.key("up");
  ui.key("up");
  ui.key("up");
  ui.key("enter");
  expect(draw(100, 120)).toMatch(
    /▾ 2 tool calls[^\n]*\n│ +✓ read +catalog.ts +8s +16:32:02[^\n]*\n│ +✗ read +catalog.ts +6s +16:32:03/,
  );
  ui.key("p");
  expect(draw()).not.toContain("catalog.ts");
});

test("running tool ticks without another snapshot and preserves narrow times", () => {
  const view = transcript(["Run"]);
  const t = view.turns[0];
  t.status = "running";
  t.events = [
    {
      type: "tool",
      toolCallId: "t",
      startedAt,
      finishedAt: null,
      status: "in_progress",
      kind: "execute",
      title: "bun test",
    },
  ];
  const { ui, draw } = inspector(view);
  const start = Date.parse(startedAt);
  expect(draw(96, 60, view, start + 5000)).toContain("running: bun test · 5s");
  expect(draw(96, 60, view, start + 9000)).toContain("running: bun test · 9s");
  ui.key("enter");
  const narrow = draw(23, 65, view, start + 9000);
  expect(narrow).toMatch(/… +9s +16:32:00/);
  expect(narrow.split("\n").every((row) => Bun.stringWidth(row) === 23)).toBe(
    true,
  );
});

test("deliveries retain status and permissions retain decisions", () => {
  const view = transcript(["Review"]);
  view.turns[0].events = [
    "pending",
    "selected",
    "selected",
    "denied",
    "cancelled",
    "cancelled",
  ].map((outcome, i) => ({
    type: "permission",
    at: startedAt,
    requestId: String(i),
    description: "Read catalog",
    outcome,
    expiresAt: i === 0 ? startedAt : null,
    decidedAt: i === 1 ? startedAt : null,
    decidedBy: [null, "allowance", "caller", "deny", "adapter", "runner"][i],
    optionKind: i === 1 ? "allow_once" : "reject_once",
  }));
  const history: Transcript = {
    ...view,
    messages: [
      ...(["queued", "discarded", "unknown"] as const).map((status) => ({
        messageId: status,
        queuedAt: startedAt,
        prompt: `Next ${status}`,
        status,
        turnNumber: null,
      })),
      { messageId: "old", status: "queued", turnNumber: null },
    ],
  };
  const frame = inspector(history).draw(105, 100);
  for (const label of [
    "pending · expires 16:32:00",
    "allowed (allowance) · 16:32:00",
    "rejected (caller)",
    "denied (deny)",
    "cancelled (adapter)",
    "cancelled (runner)",
  ])
    expect(frame).toContain(label);
  expect(frame).not.toContain("cancelled (runner) ·");
  for (const status of ["queued", "discarded", "unknown"]) {
    expect(frame.indexOf(`┃ › Next ${status}`)).toBeGreaterThan(
      frame.indexOf("✓ completed"),
    );
    expect(frame).toContain(`┃   ${status}`);
  }
  expect(frame).toContain("Follow-up old · queued");
});

test("keyboard help lists both toggle keys and message jumps", () => {
  const { ui, draw } = inspector(transcript(["Test"]));
  ui.key("?");
  const frame = draw(85, 75);
  for (const label of [
    "Enter / Space",
    "⇧Tab",
    "Jump to your previous message",
    "Jump to your next message",
    "focused item",
  ])
    expect(frame).toContain(label);
});

test("text events have one separator after a trailing newline", () => {
  const view = transcript(["Read"]);
  view.turns[0].events = [
    { type: "text", at: startedAt, text: "a\n" },
    { type: "text", at: startedAt, text: "b" },
  ];
  expect(inspector(view).draw()).toMatch(/│ a +│\n│ +│\n│ 16:32:00 +│\n│ b +│/);
});

test.each([
  ["x\n", ["┃ › x"], false],
  ["1\n2\n3\n", ["┃ › 1", "┃   2", "┃   3"], false],
  ["1\n\n3\n4\n", ["┃ › 1", "┃   ", "┃   3", "┃   4"], true],
  [" \n\n", ["┃ › "], false],
] satisfies [string, string[], boolean][])(
  "prompt spacing and disclosure for %j",
  (prompt, expected, long) => {
    const view = transcript([prompt]);
    const layout = (expanded: ReadonlySet<string>) =>
      timelineLayout(
        view,
        60,
        expanded,
        () => "time",
        (text) => text.split("\n").map((row) => `\x1b[32m${row}\x1b[0m`),
        now,
        session,
      );
    const closed = layout(new Set());
    const item = closed.items[0];
    expect(item.expandable).toBe(long);
    if (long) expect(closed.rows[item.end - 1]).toContain("(+1 lines)");
    const open = layout(new Set([item.key]));
    expect(
      open.rows.slice(1, open.items[0].end).map((row) => Bun.stripANSI(row)),
    ).toEqual(expected);
  },
);

test.each(["a\n\n", "a\r\n\r\n"])(
  "plain answer %j has one separator before completion",
  (answer) => {
    const view = transcript(["Read"]);
    view.turns[0].response = answer;
    const { ui, draw } = inspector(view);
    ui.key("m");
    expect(draw()).toMatch(/│ a +│\n│ +│\n│ ✓ completed/);
  },
);

test.each([80, 32])(
  "facts follow the last informative header row at %i columns",
  (width) => {
    const ui = createDashboard();
    const selected: MonitorSession = {
      ...session,
      status: "completed",
      target: "codex",
      model: "example",
      effort: "medium",
      contextWindow: {
        used: 45606,
        size: 1000000,
        cost: { amount: 0.00421, currency: "uSd" },
      },
    };
    const view = transcript(["Request"]);
    view.turns[0].response = "One\nTwo\nThree\nFour\nFive\nSix";
    const draw = (height: number) =>
      Bun.stripANSI(ui.render([selected], "Offline", width, height, now, view));
    const facts = /codex │ examp.* │ medium/;
    draw(18);
    ui.key("enter");

    const spacer = draw(18);
    expect(spacer.split("\n")[2]).toContain("Request");
    expect(spacer).toMatch(facts);

    ui.key("end");
    const adjacent = draw(19);
    expect(adjacent.split("\n")[2]).toContain("Duration");
    expect(adjacent.split("\n")[3]).toMatch(/^│ +│$/);
    expect(adjacent).not.toMatch(facts);

    ui.key("end");
    expect(draw(5)).not.toMatch(facts);

    if (width === 32) {
      ui.key("home");
      const header = draw(40).split("\n");
      expect(header[2]).toContain("Context");
      expect(header[2]).not.toContain("uSd");
      expect(header[3]).toContain("0.00421");
      expect(header[4]).toContain("uSd");
    }
  },
);
