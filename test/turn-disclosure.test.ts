import { expect, test } from "bun:test";
import { createDashboard, type MonitorSession } from "../src/dashboard.ts";
import {
  type DashboardOptions,
  resolveMonitorConfig,
} from "../src/monitor-config.ts";
import { paint } from "../src/terminal-chrome.ts";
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

test("a single turn stays open and can be read from first prompt line to last answer line", () => {
  const prompt = numberedLines(60, "Prompt record");
  const answer = numberedLines(100, "Answer record");
  const view = transcript([prompt.join("\n")]);
  view.turns[0].response = answer.join("\n");
  const { ui, draw } = inspector(view);
  const frame = () => draw(42, 16);
  const first = frame();
  for (const key of ["enter", "p", "tab"]) ui.key(key);
  expect(frame()).toBe(first);
  const pages = [first];
  while (pages.length < 25 && !pages.at(-1)?.includes(answer[99])) {
    ui.key("pagedown");
    pages.push(frame());
  }
  const read = pages.join("\n");
  for (const line of [...prompt, ...answer]) expect(read).toContain(line);
  expect(read).toContain("▾ Message 1 · completed · 16:32");
  expect(read).not.toMatch(/lines hidden|▸|toggle/);
  const last = frame();
  ui.key("up");
  expect(frame()).not.toBe(last);
  ui.mouse({ kind: "wheelDown", x: 8, y: 6 });
  expect(frame()).toBe(last);
});

test.each(["default", "vim", "emacs"])(
  "%s preset navigates and toggles independent headers, including legacy remaps",
  (preset) => {
    const options = resolveMonitorConfig({
      preset,
      dateTimeFormat: "de-DE",
      bindings: { toggleDetails: "Space", togglePrompt: "x", nextPrompt: "z" },
    });
    const { ui, draw } = inspector(transcript(prompts), options);
    const press = (key: string) => {
      const command = options.bindings.byKey.get(key);
      if (command) ui.key(command);
      return draw();
    };
    const initial = draw();
    expect(initial).toMatch(
      /▸ Message 1 · completed · 16:32 · First request\. First detail\./,
    );
    expect(initial).toMatch(/› ▾ Message 3 · completed · 16:32 ━/);
    expect(initial).not.toMatch(/Answer to turn [12]/);
    expect(initial).toContain("Answer to turn 3.");
    expect(press("Enter")).toBe(initial);
    expect(press(options.bindings.byAction.moveUp[0])).toContain(
      "› ▸ Message 2",
    );
    expect(press("Space")).toContain("Answer to turn 2.");
    expect(draw()).toContain("Answer to turn 3.");
    expect(press("x")).not.toContain("Answer to turn 2.");
    expect(press(options.bindings.byAction.moveDown[0])).toContain(
      "› ▾ Message 3",
    );
    expect(press("z")).toContain("› ▸ Message 1");
    expect(press("x")).toContain("Answer to turn 1.");
    expect(press(options.bindings.byAction.back[0])).toContain(
      "Active sessions",
    );
  },
);

test("clicks target only current header rows and respect disabled mouse", () => {
  const { ui, draw } = inspector(transcript(prompts));
  const click = (text: string, x: number) => {
    const y =
      draw()
        .split("\n")
        .findIndex((line) => line.includes(text)) + 1;
    expect(y).toBeGreaterThan(0);
    ui.mouse({ kind: "click", x, y });
  };
  const initial = draw();
  click("Message 1", 1);
  click("Answer to turn 3.", 8);
  expect(draw()).toBe(initial);
  ui.configure({ mouseEnabled: false, dateTimeFormat: "de-DE" });
  click("Message 1", 8);
  expect(draw()).toBe(initial);
  ui.configure({ mouseEnabled: true, dateTimeFormat: "de-DE" });
  click("Message 1", 8);
  expect(draw()).toContain("› ▾ Message 1");
  expect(draw()).toContain("Answer to turn 3.");
  click("Message 3", 32);
  expect(draw()).toContain("› ▸ Message 3");
  expect(draw()).toContain("Answer to turn 1.");
  expect(draw()).not.toContain("Answer to turn 3.");
});

test("live snapshots retain the visible answer, focus and explicit choices as turns arrive", () => {
  const one = transcript(["Initial request."]);
  one.turns[0].response = numberedLines(85, "Reading").join("\n");
  const { ui, draw } = inspector(one);
  const frame = (view = one) => draw(44, 13, view);
  frame();
  ui.key("end");
  frame();
  ui.key("pageup");
  const body = (s: string) =>
    s.split("\n").filter((line) => line.includes("Reading"));
  const reading = body(frame());
  expect(reading.length).toBeGreaterThan(5);
  const two = transcript([
    "Initial request.\nNew prompt detail.",
    "Next request.",
  ]);
  two.turns[0].response = one.turns[0].response;
  expect(body(frame(two))).toEqual(reading);
  expect(draw(96, 130, two)).toContain("› ▾ Message 1");
  ui.key("down");
  ui.key("enter");
  expect(draw(96, 130, two)).toContain("› ▸ Message 2");
  const three = { ...two, turns: [...two.turns, transcript(prompts).turns[2]] };
  const arriving = draw(96, 130, three);
  expect(arriving).toContain("› ▸ Message 2");
  expect(arriving).toContain("▾ Message 3");
  expect(arriving).toContain("Reading [85]");
  ui.key("up");
  ui.key("enter");
  expect(draw(96, 130, three)).not.toContain("Reading [85]");
  ui.key("left");
  ui.key("right");
  const reopened = draw(96, 130, three);
  expect(reopened).toContain("› ▾ Message 3");
  expect(reopened).toContain("▸ Message 1");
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
  expect(draw(96, 150, updated)).toContain("› ▾ Message 1");
});

test("collapsed preview fits one row while the open prompt retains Unicode and newlines", () => {
  const prompt = "界👩‍💻e\u0301".repeat(30);
  const { ui, draw } = inspector(
    transcript([`${prompt}\nLast detail.`, "Next"]),
  );
  const narrow = draw(45, 90);
  expect(narrow.split("\n").filter((line) => line.includes("界"))).toHaveLength(
    1,
  );
  expect(narrow).not.toContain("Last detail.");
  ui.key("up");
  ui.key("enter");
  const open = draw(45, 90);
  expect(
    open
      .split("\n")
      .filter((line) => /界|👩/u.test(line))
      .map((line) => line.slice(2, -2).trim())
      .join(""),
  ).toBe(prompt);
  expect(open).toContain("Last detail.");
  expect(open.split("\n").every((line) => Bun.stringWidth(line) === 45)).toBe(
    true,
  );
});

test("message headers preserve status, use local dates and refresh on midnight or settings changes", () => {
  const view = transcript([
    "Review the draft.\nKeep the title.",
    "Read the sample.",
  ]);
  view.turns[0].status = "running";
  view.turns[0].messageId = "d98f96af-ec0c-4884-8cb3-90a159ef90dd";
  view.turns[1].startedAt = new Date(2026, 11, 2, 14, 8).toISOString();
  view.turns[1].finishedAt = new Date(2026, 11, 2, 14, 9, 45).toISOString();
  const { ui, draw } = inspector(view);
  // The running turn opens first, even when a later turn has finished.
  const expanded = draw();
  expect(expanded).toContain(
    "▸ Message 2 · completed · 02.12.2026 · 14:08 · Read the sample.",
  );
  ui.key("down");
  ui.key("enter");
  const finished = draw();
  expect(finished).toContain("▾ Message 2 · completed · 02.12.2026 · 14:08 ━");
  expect(finished).toContain("Finished 02.12.2026 · 14:09:45");
  expect(finished).not.toContain(view.turns[1].finishedAt);
  ui.key("up");
  expect(expanded).toMatch(
    /▾ Message 1 · running · 16:32 ━+ │\n│ {5}Review the draft\./,
  );
  expect(expanded).toContain("Answer to turn 1.");
  expect(expanded).toContain(`Message ID ${view.turns[0].messageId}`);
  expect(expanded).not.toMatch(/Prompt ━|\bTurn 1\b/);
  expect(expanded).not.toContain(startedAt);

  const midnight = new Date(2026, 11, 4, 0, 0).getTime();
  expect(draw(96, 68, view, midnight)).toContain(
    "› ▾ Message 1 · running · 03.12.2026 · 16:32",
  );
  ui.configure({ dateTimeFormat: "en-US" });
  expect(draw(96, 68, view, midnight)).toContain(
    "› ▾ Message 1 · running · 12/03/2026 · 4:32 PM",
  );
});

test("wraps narrow message headings and accepts a click on the timestamp continuation", () => {
  const view = transcript(prompts);
  const { ui, draw } = inspector(view);
  const frame = draw(27, 60).split("\n");
  expect(frame.every((line) => Bun.stringWidth(line) === 27)).toBe(true);
  const header = frame.findIndex((line) => line.includes("▸ Message 1"));
  expect(header).toBeGreaterThan(0);
  expect(frame[header + 1]).toContain("16:32");
  ui.mouse({ kind: "click", x: 8, y: header + 2 });
  expect(draw(27, 60)).toContain("› ▾ Message 1");
  expect(draw(27, 60)).toContain("Answer to turn 1.");
});

test("help shows unbound legacy shortcuts while primary turn controls remain available", () => {
  const options = resolveMonitorConfig({
    bindings: { pageUp: ["p", "P"], pageDown: ["Tab", "n"] },
  });
  const { ui, draw } = inspector(transcript(prompts), options);
  ui.key("?");
  const help = draw(120, 60);
  expect(help).toMatch(/Unbound +Expand or collapse the focused/);
  expect(help).toMatch(/Unbound +Focus the next turn/);
  ui.key("escape");
  ui.key("up");
  ui.key("enter");
  expect(draw()).toContain("Answer to turn 2.");
});

test("follows live answers at the end and offers a centered jump otherwise", () => {
  const growing = (lines: number) => {
    const view = transcript(["Watch the answer."]);
    view.turns[0].status = "running";
    view.turns[0].response = numberedLines(lines, "Stream").join("\n");
    return view;
  };
  const { ui, draw } = inspector(growing(40));
  const frame = (lines: number) => draw(60, 20, growing(lines));
  const jump = / ⇧↓ latest /u;
  // The end starts below the visible rows, so the reader keeps their place.
  expect(draw(60, 20)).toMatch(jump);
  expect(frame(40)).toMatch(jump);
  expect(frame(41)).not.toContain("Stream [41]");
  ui.key("end");
  expect(frame(41)).toContain("Stream [41]");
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

test("pins the session header above scrolling turns when it fits", () => {
  const view = transcript(["Read the log."]);
  view.turns[0].response = numberedLines(80, "Entry").join("\n");
  const { ui, draw } = inspector(view);
  const tall = () => draw(60, 40);
  tall();
  ui.key("end");
  const end = tall();
  expect(end).toContain("Taube ID    catalog-review");
  expect(end).toContain("Entry [80]");
  expect(end).not.toContain("Entry [40]");
  ui.key("pageup");
  const page = tall();
  expect(page).toContain("Taube ID    catalog-review");
  expect(page).not.toContain("Entry [80]");
  // A short window cannot keep ten rows for turns, so the header scrolls.
  ui.key("end");
  const short = draw(60, 24);
  expect(short).toContain("Entry [80]");
  expect(short).not.toContain("Taube ID");
});
