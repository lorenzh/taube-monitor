import { expect, test } from "bun:test";
import { createDashboard, type MonitorSession } from "../src/dashboard";

const now = Date.parse("2026-01-02T03:04:05Z");
const local = (stamp: string) => new Date(stamp).toTimeString().slice(0, 5);
const active = {
  id: "rec-z",
  target: "example-worker",
  status: "running",
  startedAt: "2026-01-02T03:03:00Z",
  requestId: "example-request-01",
  model: "example-model",
  effort: "medium",
  dispatcher: "example-router",
} satisfies MonitorSession;
const done = {
  id: "rec-a",
  target: "example-build",
  status: "completed",
  startedAt: "2026-01-02T02:00:55Z",
  finishedAt: "2026-01-02T02:01:12Z",
  exitCode: 0,
} satisfies MonitorSession;

function screen() {
  const dashboard = createDashboard();
  return {
    key: dashboard.key,
    isSearching: dashboard.isSearching,
    draw(sessions: MonitorSession[] = [done, active], columns = 84, rows = 22) {
      return Bun.stripANSI(
        dashboard.render(sessions, "Offline", columns, rows, now),
      );
    },
  };
}

function selectedRow(frame: string) {
  return frame.split("\n").find((line) => line.includes("› ")) ?? "";
}

test("draws stacked session sections with local times, working directories, source and global totals", () => {
  const input = [done, active];
  const frame = screen().draw(input, 120);
  for (const text of [
    "TAUBE MONITOR",
    "Offline",
    "2 total",
    "1 running",
    "1 completed",
    "0 failed",
    "0 interrupted",
    "Active sessions",
    "Finished sessions",
    "Started",
    "Finished",
    "Duration",
    "Harness",
    "Session",
    "Dispatcher",
    "Directory",
    "Status",
    "f status",
    "h harness",
    "d dispatcher",
    "/ search",
    "c clear",
    "2/2 visible",
    "→ details",
    "? help",
  ]) {
    expect(frame).toContain(text);
  }
  const [activeRows, finishedRows] = frame.split("Finished sessions");
  expect(selectedRow(activeRows)).toMatch(
    new RegExp(`${local(active.startedAt)} +—`),
  );
  expect(activeRows).toMatch(
    /example-request-01 +example-router +example-worker +running/,
  );
  expect(finishedRows).toMatch(
    new RegExp(`${local(done.startedAt)} +${local(done.finishedAt)}`),
  );
  expect(finishedRows).toMatch(/rec-a +— +example-build +completed/);
  expect(input).toEqual([done, active]);
});

test("shows local times, live and frozen durations, and workdir suffixes on both sections", () => {
  const running = {
    ...active,
    requestId: "rec-run",
    finishedAt: done.finishedAt,
    cwd: "/example/projects/catalog/.worktrees/worktree-界",
  };
  const completed = { ...done, cwd: "/tmp/log" };
  const missing = {
    ...done,
    id: "rec-unknown",
    startedAt: undefined,
    finishedAt: "invalid",
  };
  const sessions = [running, completed, missing];
  for (const width of [80, 100, 120]) {
    const ui = createDashboard();
    const draw = (stamp: number) =>
      Bun.stripANSI(ui.render(sessions, "Offline", width, 24, stamp)).split(
        "\n",
      );
    const initial = draw(now);
    const later = draw(now + 12_000);
    const session = (lines: string[], id: string) =>
      lines.find((line) => line.includes(id));
    expect(
      initial.filter((line) =>
        /Start(?:ed)? +(?:End|Finished) +Duration +Session +Disp(?:\.|atcher) +Harness +Status +Dir(?:ectory)?/.test(
          line,
        ),
      ),
    ).toHaveLength(2);
    expect(session(initial, running.requestId)).toMatch(
      new RegExp(
        `› ${local(running.startedAt)} +— +1m 5s +rec-run .* ….*worktree-界 +│$`,
      ),
    );
    expect(session(later, running.requestId)).toMatch(/— +1m 17s +rec-run/);
    const updated = session(initial, completed.id);
    expect(updated).toMatch(
      new RegExp(
        `${local(done.startedAt)} +${local(done.finishedAt)} +17s +rec-a .* /tmp/log +│$`,
      ),
    );
    expect(session(later, completed.id)).toBe(updated);
    expect(session(initial, missing.id)).toMatch(
      /— +— +— +rec-unknown .* — +│$/,
    );
    for (const line of [...initial, ...later])
      expect(Bun.stringWidth(line)).toBe(width);
  }
});

test("scales the table down to compact timing and session columns", () => {
  const running = {
    ...active,
    requestId: "run-01",
    cwd: "/tmp/example/project",
  };
  const ui = screen();
  const compact = ui.draw([running], 64, 18);
  expect(compact).toMatch(
    /Start +End +Duration +Session +Harness +Stat +Dir(?:ectory)?/,
  );
  expect(selectedRow(compact)).toMatch(/run-01 .*RUN +….*project/);
  const narrow = ui.draw([running], 32, 18);
  expect(narrow).toMatch(/Start +Elapsed +Session +Stat/);
  expect(selectedRow(narrow)).toMatch(/1m 5s +run-01 +RUN/);
});

test("batched keys and refreshes follow the selected ID through reordering and removal", () => {
  const ui = screen();
  ui.draw();
  ui.key("down");
  ui.key("enter");
  expect(ui.draw()).toMatch(/Session +rec-a/);
  ui.key("enter");
  const extra = { ...active, id: "rec-b", requestId: "req-b" };
  const changed: MonitorSession[] = [
    extra,
    { ...active, status: "completed" },
    { ...done, status: "running" },
  ];
  expect(selectedRow(ui.draw(changed))).toContain("rec-a");
  ui.key("j");
  ui.key("j");
  ui.key("k");
  expect(selectedRow(ui.draw(changed))).toContain("req-b");
  expect(selectedRow(ui.draw([changed[0], done]))).toContain("req-b");
  expect(selectedRow(ui.draw([done]))).toContain("rec-a");
  ui.key("up");
  expect(selectedRow(ui.draw([done]))).toContain("rec-a");
});

test("cycles every status while preserving overall totals and explains empty filters", () => {
  const ui = screen();
  ui.draw();
  ui.key("f");
  expect(ui.draw()).toContain("Status running");
  expect(ui.draw()).not.toContain(done.id);
  ui.key("f");
  expect(selectedRow(ui.draw())).toContain("rec-a");
  expect(ui.draw()).toContain("2 total");
  ui.key("f");
  expect(ui.draw()).toContain("Status failed");
  expect(ui.draw()).toContain("No matching sessions");
  ui.key("enter");
  ui.key("f");
  expect(ui.draw()).toContain("Status interrupted");
  ui.key("f");
  expect(ui.draw()).toContain("2/2 visible");
  const empty = ui.draw([]);
  expect(empty).toContain("No active sessions");
  expect(empty).toContain("No finished sessions");
});

test("shows request metadata and uses finish time for terminal sessions", () => {
  const ui = screen();
  ui.draw();
  ui.key("enter");
  const details = ui.draw();
  for (const [label, value] of [
    ["Request ID", active.requestId],
    ["Model", active.model],
    ["Effort", active.effort],
    ["Dispatcher", active.dispatcher],
    ["Duration", "1m 5s"],
  ]) {
    expect(details).toMatch(new RegExp(`${label} +${value}`));
  }
  ui.key("?");
  expect(ui.draw()).toContain("Keyboard help");
  ui.key("escape");
  expect(ui.draw()).toContain("Session details");
  ui.key("escape");
  ui.key("j");
  ui.key("enter");
  expect(ui.draw()).toMatch(/Duration +17s/);
  expect(ui.draw()).toMatch(/Exit code +0/);
  expect(ui.draw([{ ...done, finishedAt: undefined }])).toMatch(/Duration +—/);
});

test("scrolls the table and the inspector on a short terminal", () => {
  const ui = screen();
  const data = Array.from({ length: 9 }, (_, i) => ({
    ...active,
    id: `rec-${i}`,
    requestId: undefined,
  }));
  ui.draw(data, 32, 6);
  for (let i = 0; i < 8; i++) ui.key("j");
  const scrolled = ui.draw(data, 32, 6);
  expect(selectedRow(scrolled)).toContain("rec-8");
  expect(scrolled).not.toContain("rec-0");
  ui.key("enter");
  ui.draw(data, 32, 6);
  for (let i = 0; i < 20; i++) ui.key("down");
  expect(ui.draw(data, 32, 6)).toContain("2026-01-02T03:03:00Z");
  ui.key("escape");
  expect(selectedRow(ui.draw(data, 32, 6))).toContain("rec-8");
});

test("sanitizes all displayed metadata and emits only dashboard colors", () => {
  const unsafe =
    "x\x1b[2J\u009b31m\x1b]0;hidden-title\x07\r\n\t\b\u007f\u0085\u061c\u200f\u202e\u2066\u2029y";
  const record = {
    ...active,
    id: unsafe,
    target: unsafe,
    requestId: unsafe,
    model: unsafe,
    dispatcher: unsafe,
    effort: unsafe,
    cwd: unsafe,
    startedAt: unsafe,
    finishedAt: unsafe,
  };
  const ui = createDashboard();
  const original = process.env.NO_COLOR;
  try {
    for (const colored of [false, true]) {
      if (colored) delete process.env.NO_COLOR;
      else process.env.NO_COLOR = "1";
      for (const keys of [
        ["escape"],
        ["enter"],
        ["escape", "h", "d", "/", `text:${unsafe}`],
        ["enter"],
        ["c"],
      ]) {
        for (const key of keys) ui.key(key);
        const frame = ui.render([record], unsafe, 88, 24, now);
        // biome-ignore lint/suspicious/noControlCharactersInRegex: Only SGR is allowed through the renderer.
        const plain = colored ? frame.replace(/\x1b\[[0-9;]+m/g, "") : frame;
        expect(plain.replaceAll("\n", "")).not.toMatch(
          /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u,
        );
        expect(plain).not.toMatch(/hidden-title|\[2J|31m/);
        expect(plain).toContain("x");
        expect(plain.split("\n")).toHaveLength(24);
      }
    }
  } finally {
    if (original === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = original;
  }
});

test("fits each screen to terminal cells with wide glyphs and combining marks", () => {
  const wide = "界🚀e\u0301👩‍💻🇩🇪".repeat(12);
  const record = {
    ...active,
    id: wide,
    target: wide,
    requestId: wide,
    model: wide,
    cwd: wide,
  };
  const ui = createDashboard();
  for (const width of [1, 2, 5, 6, 12, 23, 24, 31, 32, 48, 52, 74, 84]) {
    for (const height of [1, 2, 3, 4, 5, 6, 7, 12, 24]) {
      for (const key of [
        "escape",
        "enter",
        "?",
        "?",
        "escape",
        "/",
        `text:${wide}`,
        "enter",
        "c",
      ]) {
        ui.key(key);
        const lines = ui.render([record], wide, width, height, now).split("\n");
        expect(lines).toHaveLength(height);
        for (const line of lines)
          expect(Bun.stringWidth(line)).toBeLessThanOrEqual(width);
      }
    }
  }
  expect(ui.render([], "live", 0, 3, now)).toBe("");
  expect(ui.render([], "live", 10, 0, now)).toBe("");
});

test("combines four filters and clears them with one key", () => {
  const match = {
    ...active,
    target: "harness-a",
    dispatcher: "router-a",
    requestId: "req-42",
  };
  const data: MonitorSession[] = [
    { ...match, id: "rec-match" },
    { ...match, id: "rec-status", status: "failed" },
    { ...match, id: "rec-harness", target: "harness-b" },
    { ...match, id: "rec-router", dispatcher: "router-b" },
    { ...match, id: "rec-query", requestId: "req-13" },
    { ...match, id: "rec-unassigned", dispatcher: undefined },
  ];
  const ui = screen();
  expect(ui.draw(data)).toContain("6/6 visible");
  ui.key("f");
  expect(ui.draw(data)).toContain("5/6 visible");
  ui.key("h");
  expect(ui.draw(data)).toContain("4/6 visible");
  ui.key("d");
  expect(ui.draw(data)).toContain("2/6 visible");
  ui.key("/");
  ui.key("text:Req-42");
  expect(ui.draw(data)).toContain("1/6 visible");
  ui.key("enter");
  const frame = ui.draw(data);
  for (const label of [
    "Status running",
    "Harness harness-a",
    "Dispatcher router-a",
    "Search Req-42",
    "1/6 visible",
    "6 total",
  ])
    expect(frame).toContain(label);
  ui.key("enter");
  expect(ui.draw(data)).toMatch(/Session +rec-match/);
  ui.key("escape");
  ui.key("c");
  const cleared = ui.draw(data);
  expect(cleared).toContain("6/6 visible");
  expect(cleared.match(/req-42/g)).toHaveLength(5);
  expect(cleared).toContain("req-13");
  expect(cleared).not.toMatch(
    /Status running|Harness harness-a|Dispatcher router-a|Search Req-42/,
  );
});

test("cycles distinct harnesses and dispatchers in order, then returns to all", () => {
  const ui = screen();
  const data = [
    { ...active, id: "rec-3", target: "gamma", dispatcher: "west" },
    { ...active, id: "rec-2", target: "alpha", dispatcher: "east" },
    { ...active, id: "rec-1", target: "alpha", dispatcher: "west" },
  ];
  ui.draw(data);
  for (const [key, labels] of [
    ["h", ["Harness alpha", "Harness gamma", "3/3 visible"]],
    ["d", ["Dispatcher east", "Dispatcher west", "3/3 visible"]],
  ] as const) {
    for (const label of labels) {
      ui.key(key);
      expect(ui.draw(data)).toContain(label);
    }
  }
  ui.key("d");
  const updated = [
    data[0],
    { ...active, id: "rec-new", dispatcher: "central" },
  ];
  expect(ui.draw(updated)).toContain("0/2 visible");
  ui.key("d");
  expect(ui.draw(updated)).toContain("2/2 visible");
});

test("edits live, treats command keys as text and restores an accepted search and its selection", () => {
  const ui = screen();
  const data = [
    { ...active, id: "rec-1", requestId: "request-hfdcq" },
    { ...active, id: "rec-2", requestId: "request-hfdcq-b" },
  ];
  ui.draw(data);
  expect(ui.isSearching()).toBe(false);
  ui.key("/");
  expect(ui.isSearching()).toBe(true);
  for (const k of ["h", "f", "d", "c", "q"]) ui.key(k);
  expect(ui.draw(data)).toContain("Search / hfdcq▏");
  ui.key("text:界e\u0301👩‍💻");
  expect(ui.draw(data)).toContain("0/2 visible");
  for (let i = 0; i < 3; i++) ui.key("backspace");
  expect(ui.draw(data)).toContain("2/2 visible");
  ui.key("enter");
  expect(ui.isSearching()).toBe(false);
  ui.key("down");
  ui.key("/");
  ui.key("text:no-match");
  expect(ui.draw(data)).toContain("No matching sessions");
  ui.key("escape");
  expect(ui.isSearching()).toBe(false);
  const restored = ui.draw(data, 120);
  expect(restored).toContain("Search hfdcq");
  expect(selectedRow(restored)).toContain("request-hfdcq-b");
  ui.key("/");
  ui.key("backspace");
  ui.key("enter");
  expect(ui.draw(data)).toMatch(/Search hfdc\s/);
  ui.key("c");
  expect(ui.draw(data)).not.toContain("Search hfdc");
});

test("searches the full session ID, request ID, dispatcher and harness case-insensitively", () => {
  const ui = screen();
  const data = [active, done];
  ui.draw(data);
  for (const query of ["Ec-Z", "QuEsT-01", "Le-RoUtEr", "Le-WoRkEr"]) {
    ui.key("/");
    ui.key(`text:${query}`);
    expect(ui.draw(data)).toContain("1/2 visible");
    expect(selectedRow(ui.draw(data, 120))).toContain("example-request-01");
    ui.key("escape");
    expect(ui.draw(data)).toContain("2/2 visible");
  }
  ui.key("?");
  const help = ui.draw(data, 84, 26);
  expect(help).toMatch(/Search session ID, request ID, dispatcher or harness/);
  expect(help).toContain("Clear all filters");
});

test("keeps suffixes of long dispatchers and the active search cursor visible", () => {
  const ui = screen();
  const common = `dispatcher-${"界".repeat(80)}`;
  const data = ["east", "west"].map((suffix) => ({
    ...active,
    id: `rec-${suffix}`,
    dispatcher: common + suffix,
  }));
  for (let i = 0; i < 200; i++) {
    data.push({
      ...active,
      id: `rec-${i}`,
      requestId: `req-${i}`,
      dispatcher: `router-${i}`,
    });
  }
  ui.draw(data);
  ui.key("d");
  expect(ui.draw(data, 42, 12)).toMatch(/Dispatcher .*….*east/);
  ui.key("d");
  expect(ui.draw(data, 42, 12)).toMatch(/Dispatcher .*….*west/);
  ui.key("/");
  ui.key(`text:${common}west`);
  const frame = ui.draw(data, 42, 12);
  expect(frame).toMatch(/Search \/ ….*west▏/);
  expect(frame).toContain("1/202 visible");
  ui.key("enter");
  expect(ui.draw(data, 42, 12)).toMatch(/Search .*….*west/);
  ui.key("c");
  ui.key("/");
  ui.key("text:router-173");
  expect(selectedRow(ui.draw(data, 42, 12))).toContain("req-173");
});

test("a status change keeps focus on its Taube ID across sections with duplicate request IDs", () => {
  const ui = screen();
  const other = { ...active, id: "rec-b" };
  const initial = [active, done, other];
  ui.draw(initial);
  ui.key("down");
  ui.key("enter");
  expect(ui.draw(initial)).toMatch(/Session +rec-z/);
  const updated: MonitorSession[] = [
    {
      ...active,
      status: "failed",
      finishedAt: "2026-01-02T03:04:04Z",
      exitCode: 1,
    },
    done,
    other,
  ];
  const details = ui.draw(updated);
  expect(details).toMatch(/Session +rec-z/);
  expect(details).toMatch(/Status +failed/);
  ui.key("escape");
  const [activeRows, finishedRows] = ui
    .draw(updated, 120)
    .split("Finished sessions");
  expect(selectedRow(activeRows)).toBe("");
  expect(selectedRow(finishedRows)).toMatch(/example-request-01 .*failed/);
  ui.key("up");
  expect(selectedRow(ui.draw(updated, 120))).toMatch(
    /example-request-01 .*running/,
  );
});

test("finished sessions sort by finish instant across days and time zones, then unknowns", () => {
  const data: MonitorSession[] = [
    { ...done, id: "rec-a", finishedAt: undefined },
    {
      ...done,
      id: "rec-b",
      finishedAt: "2026-01-01T23:59:00Z",
      status: "interrupted",
    },
    {
      ...done,
      id: "rec-c",
      finishedAt: "2026-01-02T01:05:00+02:00",
      status: "failed",
    },
    { ...done, id: "rec-d", finishedAt: "2026-01-02T00:01:00Z" },
    { ...done, id: "rec-e", finishedAt: "invalid" },
    { ...active, startedAt: undefined },
  ];
  const [activeRows, finishedRows] = screen()
    .draw(data, 120)
    .split("Finished sessions");
  expect(activeRows).toMatch(/› — +— +— +example-request-01/);
  expect(finishedRows.match(/rec-[a-z]/g)).toEqual([
    "rec-d",
    "rec-b",
    "rec-c",
    "rec-a",
    "rec-e",
  ]);
  expect(finishedRows).toMatch(/rec-b .*interrupted/);
  expect(finishedRows).toMatch(/rec-c .*failed/);
  expect(finishedRows).toMatch(/— +rec-a/);
  expect(finishedRows).toMatch(/— +rec-e/);
});

test("busy sections share rows and scroll independently at normal and narrow sizes", () => {
  const data = Array.from({ length: 20 }, (_, i) => {
    const n = String(i).padStart(2, "0");
    return [
      { ...active, id: `run-${n}`, requestId: undefined },
      { ...done, id: `end-${n}` },
    ];
  }).flat();
  for (const [width, height] of [
    [80, 24],
    [32, 12],
  ]) {
    const ui = screen();
    const [activeRows, finishedRows] = ui
      .draw(data, width, height)
      .split("Finished sessions");
    expect(activeRows).toContain("Active sessions");
    const runningRows = activeRows.match(/run-\d+/g) ?? [];
    const finishedIds = finishedRows.match(/end-\d+/g) ?? [];
    expect(runningRows.length).toBeGreaterThanOrEqual(2);
    expect(finishedIds.length).toBeGreaterThanOrEqual(2);
    expect(
      Math.abs(runningRows.length - finishedIds.length),
    ).toBeLessThanOrEqual(1);
    for (let i = 1; i < 20; i++) ui.key("j");
    expect(selectedRow(ui.draw(data, width, height))).toContain("run-19");
    ui.key("j");
    expect(selectedRow(ui.draw(data, width, height))).toContain("end-00");
    for (let i = 1; i < 20; i++) ui.key("j");
    const frame = ui.draw(data, width, height);
    expect(selectedRow(frame)).toContain("end-19");
    expect(frame).toContain("run-19");
    expect(frame).not.toContain("end-00");
  }
});

test("uses arrows and the Back label for one-way navigation", () => {
  const ui = createDashboard();
  const data = [active, done];
  const draw = () => Bun.stripANSI(ui.render(data, "Offline", 84, 22, now));
  draw();
  ui.key("down");
  ui.key("right");
  ui.key("right");
  expect(ui.inspectedSessionId()).toBe(done.id);
  const footer =
    draw()
      .split("\n")
      .findIndex((line) => line.startsWith("← back")) + 1;
  expect(footer).toBe(22);
  ui.mouse({ kind: "click", x: 9, y: footer });
  expect(ui.inspectedSessionId()).toBe(done.id);
  ui.mouse({ kind: "click", x: 2, y: footer });
  expect(selectedRow(draw())).toContain(done.id);
  ui.key("right");
  ui.key("left");
  ui.key("left");
  expect(selectedRow(draw())).toContain(done.id);
});

test("clicks the session at its rendered coordinates after filtering, scrolling and resizing", () => {
  const ui = createDashboard();
  const sessions = Array.from({ length: 35 }, (_, i) => ({
    ...done,
    id: `session-${String(i).padStart(2, "0")}`,
  }));
  const data = [active, ...sessions];
  const draw = (width = 84, height = 16) =>
    Bun.stripANSI(ui.render(data, "Offline", width, height, now));
  let lines = draw().split("\n");
  const click = (index: number, x = 4) =>
    ui.mouse({ kind: "click", x, y: index + 1 });
  click(lines.findIndex((line) => line.includes("Finished sessions")));
  expect(ui.inspectedSessionId()).toBeUndefined();
  ui.key("/");
  ui.key("text:session-");
  click(lines.findIndex((line) => line.includes("session-")));
  expect(ui.isSearching()).toBe(true);
  ui.key("enter");
  draw();
  for (let i = 0; i < 20; i++) ui.mouse({ kind: "wheelDown", x: 4, y: 9 });
  lines = draw(58, 12).split("\n");
  const index = lines.findIndex(
    (line) =>
      line.includes("session-") &&
      !line.includes("Search") &&
      !line.includes("›"),
  );
  expect(index).toBeGreaterThan(0);
  const id = lines[index].match(/session-\d\d/)?.[0];
  expect(id).toBeDefined();
  click(index, 1);
  expect(ui.inspectedSessionId()).toBeUndefined();
  click(index);
  expect(ui.inspectedSessionId()).toBe(id);
  const firstPage = draw(58, 8);
  ui.mouse({ kind: "wheelDown", x: 4, y: 4 });
  expect(draw(58, 8)).not.toBe(firstPage);
  ui.mouse({ kind: "wheelUp", x: 4, y: 4 });
  expect(draw(58, 8)).toBe(firstPage);
});

test("uses the chosen columns in order on both sections and preserves all detail fields", () => {
  const ui = createDashboard({
    columns: ["directory", "duration", "session"],
  });
  const data = [
    { ...active, cwd: "/work/catalog-check" },
    { ...done, cwd: "/work/catalog" },
  ];
  const render = (width: number) =>
    Bun.stripANSI(ui.render(data, "Offline", width, 40, now));
  const frame = render(100);
  expect(frame.match(/Directory +Duration +Session/g)).toHaveLength(2);
  for (const heading of ["Harness", "Disp.", "Status"])
    expect(frame).not.toContain(heading);
  expect(selectedRow(frame)).toMatch(
    /\/work\/catalog-check +1m 5s +example-request-01/,
  );
  const small = render(14);
  expect(selectedRow(small)).toContain("…");
  expect(small).not.toContain("RUN");
  for (let width = 1; width < 100; width++)
    expect(
      render(width)
        .split("\n")
        .every((row) => Bun.stringWidth(row) <= width),
    ).toBe(true);
  render(100);
  ui.key("right");
  expect(render(100)).toMatch(/Harness +example-worker/);
});
