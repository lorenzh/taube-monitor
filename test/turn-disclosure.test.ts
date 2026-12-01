import { expect, test } from "bun:test";
import { createDashboard, type MonitorSession } from "../src/dashboard.ts";
import {
  type DashboardOptions,
  resolveMonitorConfig,
} from "../src/monitor-config.ts";
import type { Transcript, Turn } from "../src/turns.ts";

const session: MonitorSession = {
  id: "catalog-review",
  status: "running",
  target: "test",
};

function transcript(prompts: string[], sessionId = session.id) {
  const turns: Turn[] = prompts.map((prompt, index) => ({
    number: index + 1,
    startedAt: "2026-01-01T10:00:00Z",
    finishedAt: null,
    status: "completed",
    stopReason: null,
    prompt,
    response: `Answer to turn ${index + 1}.`,
  }));
  return { kind: "ready", sessionId, turns } satisfies Transcript;
}

function inspector(initial: Transcript, options?: DashboardOptions) {
  const ui = createDashboard(options);
  const draw = (width = 96, height = 68, view = initial) =>
    Bun.stripANSI(
      ui.render(
        [{ ...session, id: view.sessionId }],
        "Offline",
        width,
        height,
        0,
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
  expect(read).not.toMatch(/lines hidden|▸|▾|toggle/);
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
      /▸ Turn 1 · First request\. First detail\. {2}\d\d:\d\d/,
    );
    expect(initial).toMatch(/› ▾ Turn 3 · completed {2}\d\d:\d\d/);
    expect(initial).not.toMatch(/Answer to turn [12]/);
    expect(initial).toContain("Answer to turn 3.");
    expect(press("Enter")).toBe(initial);
    expect(press(options.bindings.byAction.moveUp[0])).toContain("› ▸ Turn 2");
    expect(press("Space")).toContain("Answer to turn 2.");
    expect(draw()).toContain("Answer to turn 3.");
    expect(press("x")).not.toContain("Answer to turn 2.");
    expect(press(options.bindings.byAction.moveDown[0])).toContain(
      "› ▾ Turn 3",
    );
    expect(press("z")).toContain("› ▸ Turn 1");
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
  click("Turn 1", 1);
  click("Answer to turn 3.", 8);
  expect(draw()).toBe(initial);
  ui.configure({ mouseEnabled: false });
  click("Turn 1", 8);
  expect(draw()).toBe(initial);
  ui.configure({ mouseEnabled: true });
  click("Turn 1", 8);
  expect(draw()).toContain("› ▾ Turn 1");
  expect(draw()).toContain("Answer to turn 3.");
  click("Turn 3", 32);
  expect(draw()).toContain("› ▸ Turn 3");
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
  expect(draw(96, 130, two)).toContain("› ▾ Turn 1");
  ui.key("down");
  ui.key("enter");
  expect(draw(96, 130, two)).toContain("› ▸ Turn 2");
  const three = { ...two, turns: [...two.turns, transcript(prompts).turns[2]] };
  const arriving = draw(96, 130, three);
  expect(arriving).toContain("› ▸ Turn 2");
  expect(arriving).toContain("▾ Turn 3");
  expect(arriving).toContain("Reading [85]");
  ui.key("up");
  ui.key("enter");
  expect(draw(96, 130, three)).not.toContain("Reading [85]");
  ui.key("left");
  ui.key("right");
  const reopened = draw(96, 130, three);
  expect(reopened).toContain("› ▾ Turn 3");
  expect(reopened).toContain("▸ Turn 1");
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
  expect(draw(96, 150, updated)).toContain("› ▾ Turn 1");
});

test("collapsed preview fits one row while the open prompt retains Unicode and newlines", () => {
  const prompt = "界👩‍💻e\u0301".repeat(30);
  const { ui, draw } = inspector(
    transcript([`${prompt}\nLast detail.`, "Next"]),
  );
  const narrow = draw(32, 90);
  expect(narrow.split("\n").filter((line) => line.includes("界"))).toHaveLength(
    1,
  );
  expect(narrow).not.toContain("Last detail.");
  ui.key("up");
  ui.key("enter");
  const open = draw(32, 90);
  expect(
    open
      .split("\n")
      .filter((line) => line.includes("界"))
      .map((line) => line.slice(2, -2).trim())
      .join(""),
  ).toBe(prompt);
  expect(open).toContain("Last detail.");
  expect(open.split("\n").every((line) => Bun.stringWidth(line) === 32)).toBe(
    true,
  );
});

test("help shows unbound legacy shortcuts while primary turn controls remain available", () => {
  const options = resolveMonitorConfig({
    bindings: { pageUp: ["p", "P"], pageDown: ["Tab", "n"] },
  });
  const { ui, draw } = inspector(transcript(prompts), options);
  ui.key("?");
  const help = draw(120, 60);
  expect(help).toMatch(/Unbound +Expand or collapse the focused turn/);
  expect(help).toMatch(/Unbound +Focus the next turn/);
  ui.key("escape");
  ui.key("up");
  ui.key("enter");
  expect(draw()).toContain("Answer to turn 2.");
});
