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
    response: "Checked the catalog.",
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

const review = "Check the catalog.\nUse the sample file.\n\nReport failures.";
const prompts = [
  review,
  `${review}\nCheck empty names.`,
  `${review}\nCheck Unicode names.\nPreserve accents.`,
  `${review}\nCheck aliases.\nInclude old aliases.\nList duplicates.`,
];

test("cycles keyboard focus across every visible long prompt without scrolling", () => {
  const options = resolveMonitorConfig({
    bindings: { togglePrompt: "x", nextPrompt: "n" },
  });
  const { ui, draw } = inspector(transcript(prompts), options);
  const press = (key: string) => {
    const command = options.bindings.byKey.get(key);
    if (command) ui.key(command);
    return draw();
  };
  const firstFrame = draw();
  expect(firstFrame.match(/lines? hidden/g)).toHaveLength(3);
  expect(firstFrame).toContain("› 1 line hidden · x expand");
  expect(firstFrame).toContain("#2 · x expand · n next");
  expect(firstFrame).not.toContain("Check empty names.");
  expect(firstFrame.match(/Report failures\./g)).toHaveLength(4);
  expect(press("p")).toBe(firstFrame);
  expect(press("Tab")).toBe(firstFrame);
  for (const [number, tail] of [
    [3, "Preserve accents."],
    [4, "List duplicates."],
    [2, "Check empty names."],
  ] as const) {
    const focused = press("n");
    expect(focused).toContain(`#${number} · x expand`);
    expect(press("x")).toContain(tail);
    expect(draw()).toContain(`#${number} · x collapse`);
    expect(draw().match(/lines? hidden/g)).toHaveLength(2);
    expect(press("x")).toBe(focused);
  }
  expect(draw()).toBe(firstFrame);
});

test("occupied prompt defaults and fallbacks stay with their owners in details and help", () => {
  const options = resolveMonitorConfig({
    bindings: { pageUp: ["p", "P"], pageDown: ["tab", "n"] },
  });
  const { byAction, byKey } = options.bindings;
  expect(byAction.togglePrompt).toEqual([]);
  expect(byAction.nextPrompt).toEqual([]);
  expect([...byKey.values()]).not.toContain("p");
  expect([...byKey.values()]).not.toContain("tab");
  const { ui, draw } = inspector(transcript(prompts), options);
  expect(draw()).toContain("#2 · expand (unbound) · focus (unbound)");
  expect(draw()).toContain(
    "2 lines hidden · focus (unbound), expand (unbound)",
  );
  ui.key("?");
  const help = draw();
  expect(help).toMatch(/Unbound +Expand or collapse/);
  expect(help).toMatch(/Unbound +Focus the next/);
});

test("clicking an unfocused marker toggles only its turn and ignores adjacent cells", () => {
  const view = transcript(prompts);
  const { ui, draw } = inspector(view);
  const preview = draw();
  const lines = preview.split("\n");
  const row = lines.findIndex((line) => line.includes("3 lines hidden"));
  const click = (x: number) => ui.mouse({ kind: "click", x, y: row + 1 });
  click(1);
  click(95);
  expect(draw()).toBe(preview);
  const x = lines[row].indexOf("3 lines hidden") + 1;
  ui.configure({ mouseEnabled: false });
  click(x);
  expect(draw()).toBe(preview);
  ui.configure({ mouseEnabled: true });
  click(x);
  const open = draw();
  expect(open).toContain("List duplicates.");
  expect(open).toContain("#4 · p collapse");
  expect(open).not.toContain("Preserve accents.");
  const expandedRow = open
    .split("\n")
    .findIndex((line) => line.includes("› Expanded"));
  ui.mouse({ kind: "click", x: 3, y: expandedRow + 1 });
  expect(draw()).toContain("› 3 lines hidden · p expand");
  expect(draw()).not.toContain("List duplicates.");
});

test("paging past one prompt makes a later visible turn the keyboard target", () => {
  const { ui, draw } = inspector(transcript(prompts));
  const frame = () => draw(48, 15);
  ui.key("home");
  expect(frame()).not.toContain("p expand");
  ui.key("p");
  ui.key("end");
  expect(frame()).toContain("#4 · p expand");
  ui.key("p");
  expect(frame()).toContain("#4 · p collapse");
  ui.key("end");
  expect(frame()).toContain("List duplicates.");
  ui.key("home");
  const previews = draw();
  expect(previews).toContain("1 line hidden");
  expect(previews).toContain("2 lines hidden");
  expect(previews).not.toContain("3 lines hidden");
});

test("counts wrapped display rows on resize and restores every Unicode grapheme", () => {
  const unit = "界👩‍💻e\u0301";
  const prompt = unit.repeat(30);
  const { ui, draw } = inspector(transcript([prompt]));
  // Prompt content is 20 cells at 26 columns, including frame and indentation.
  const narrow = draw(26);
  expect(narrow).toContain("4 lines hidden");
  expect(narrow.match(/界/g)).toHaveLength(16);
  ui.key("p");
  const open = draw(26);
  const content = open.split("\n").filter((line) => line.includes("界"));
  expect(content.map((line) => line.slice(2, -2).trim()).join("")).toBe(prompt);
  expect(open.split("\n").every((line) => Bun.stringWidth(line) === 26)).toBe(
    true,
  );
  expect(draw(96)).not.toMatch(/hidden|collapse|expand/);
  expect(draw(26)).toBe(open);
  ui.key("p");
  expect(draw(26)).toBe(narrow);
  expect(draw(36)).toContain("1 line hidden");
});

test.each(["keyboard", "mouse"])(
  "pages through a whole expanded prompt, then collapses from its interior with the %s",
  (input) => {
    const records = Array.from(
      { length: 60 },
      (_, i) => `Validate record [${i + 1}]`,
    );
    const view = transcript([records.join("\n")]);
    const { ui, draw } = inspector(view);
    const frame = () => draw(52, 14);
    ui.key("end");
    expect(frame()).toContain("56 lines hidden");
    ui.key("p");
    const pages = [frame()];
    while (
      pages.length < 14 &&
      !pages.at(-1)?.includes("Checked the catalog.")
    ) {
      ui.key("pagedown");
      pages.push(frame());
    }
    const read = pages.join("\n");
    for (const record of records) expect(read).toContain(record);
    expect(pages.at(-1)).toContain("Checked the catalog.");
    ui.key("pageup");
    const middle = frame();
    expect(middle).toContain("#1 · p collapse");
    expect(middle).not.toContain("Expanded");
    const update = transcript([records.join("\n")]);
    update.turns[0].response += " New results arrived.";
    expect(draw(52, 14, update)).toBe(middle);
    if (input === "mouse") {
      const lines = middle.split("\n");
      const row = lines.findIndex((line) => line.includes("#1 · p collapse"));
      ui.mouse({
        kind: "click",
        x: lines[row].indexOf("p collapse") + 1,
        y: row + 1,
      });
    } else ui.key("p");
    expect(frame()).toContain("Validate record [1]");
    expect(frame()).toContain("56 lines hidden");
  },
);

test("keeps the expanded turn across live snapshots and resets it on session changes", () => {
  const view = transcript(prompts.slice(1, 3));
  const { ui, draw } = inspector(view);
  draw();
  ui.key("tab");
  ui.key("p");
  const update = transcript([...prompts.slice(1, 3), prompts[3]]);
  update.turns[1].response = `${"Received another result.\n".repeat(6)}Finished checking.`;
  update.turns[1].prompt += "\nInclude new records.";
  const live = draw(96, 68, update);
  expect(live).toContain("#2 · p collapse");
  expect(live).toContain("Include new records.");
  expect(live).toContain("Finished checking.");
  expect(live).not.toContain("List duplicates.");
  const other = transcript(prompts.slice(1, 3), "unrelated-session");
  expect(draw(96, 68, other)).not.toContain("Preserve accents.");
  expect(draw(96, 68, view)).toContain("2 lines hidden");
});
