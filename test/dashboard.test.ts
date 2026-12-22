import { expect, test } from "bun:test";
import { createDashboard } from "../src/dashboard";
import { applyEvent, readEvents } from "../src/events";
import { projectSession } from "../src/monitor";
import { queuedCell, queuedMark } from "../src/session-presentation.ts";
import type { MonitorSession } from "../src/state/session.ts";

const now = new Date(2026, 0, 2, 3, 4, 5).getTime();
const localTime = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});
const local = (stamp: string) => localTime.format(new Date(stamp));
const active = {
  id: "rec-z",
  acpSessionId: "acp-z",
  dispatcherProject: "/caller/catalog",
  dispatcherCwd: "/caller/catalog/tasks",
  target: "example-worker",
  status: "running",
  startedAt: new Date(2026, 0, 2, 3, 3, 0).toISOString(),
  requestId: "example-request-01",
  model: "example-model",
  effort: "medium",
  dispatcher: "example-router",
} satisfies MonitorSession;
const done = {
  id: "rec-a",
  acpSessionId: "acp-a",
  target: "example-build",
  status: "completed",
  startedAt: new Date(2026, 0, 2, 2, 0, 55).toISOString(),
  finishedAt: new Date(2026, 0, 2, 2, 1, 12).toISOString(),
  exitCode: 0,
} satisfies MonitorSession;
const queued = {
  id: "rec-q",
  target: "example-queue",
  status: "queued",
  requestId: "oldest",
  queuedAt: new Date(now - 125_000).toISOString(),
  startedAt: new Date(now - 125_000).toISOString(),
  timing: { slotWaitMs: 0 },
} satisfies MonitorSession;

function screen() {
  const dashboard = createDashboard({ dateTimeFormat: "en-US" });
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

test("draws stacked session sections with local times, working directories, source and section totals", () => {
  const running = { ...active, target: "example-run" };
  const input = [done, running];
  const frame = screen().draw(input, 230);
  for (const text of [
    "TAUBE MONITOR",
    "Offline",
    "Active sessions  1  ─",
    "Finished sessions  1  ─",
    "1 completed",
    "Active sessions",
    "Finished sessions",
    "STARTED",
    "FINISHED",
    "DURATION",
    "HARNESS",
    "ACP SESSION",
    "ALIAS",
    "PROJECT",
    "DISPATCHER",
    "TARGET CWD",
    "STATUS",
    "f status",
    "h harness",
    "d dispatcher",
    "/ search",
    "→ details",
    "? help",
  ]) {
    expect(frame).toContain(text);
  }
  expect(frame).not.toContain("2/2 visible");
  const [activeRows, finishedRows] = frame.split("Finished sessions");
  expect(finishedRows).not.toMatch(/0 (?:failed|interrupted)/);
  expect(selectedRow(activeRows)).toMatch(
    new RegExp(`${local(active.startedAt)} +—`),
  );
  expect(activeRows).toMatch(
    /acp-z +example-request-01 +catalog +example-run +● running +example-model +medium +example-router/,
  );
  expect(finishedRows).toMatch(
    new RegExp(`${local(done.startedAt)} +${local(done.finishedAt)}`),
  );
  expect(finishedRows).toMatch(
    /acp-a +— +unknown +example-build +✓ completed +— +— +—/,
  );
  expect(input).toEqual([done, running]);
});

test("projects queued and future watch statuses and renders both outside Finished", async () => {
  const future = { id: "rec-future", target: "example-watch", status: "next" };
  async function* input() {
    yield Buffer.from(
      [
        { type: "snapshot", sessions: [queued, future] },
        { type: "status", session: done },
      ]
        .map((event) => JSON.stringify(event))
        .join("\n"),
    );
  }

  const sessions = new Map<string, MonitorSession>();
  for await (const event of readEvents(input(), projectSession)) {
    applyEvent(sessions, event);
  }

  expect(sessions.get(queued.id)).toEqual(queued);
  for (const width of [55, 230]) {
    const [activeRows, finishedRows] = screen()
      .draw([...sessions.values()], width)
      .split("Finished sessions");
    expect(activeRows).toContain("Active sessions  2");
    expect(activeRows).toContain(width === 55 ? "WAIT" : queuedCell(queued));
    expect(activeRows).toMatch(/\bnext\b/);
    expect(finishedRows).toContain(" 1 ");
    expect(finishedRows).toContain("1 completed");
    expect(finishedRows).not.toContain("WAIT");
  }
});

test("lists oldest queued rows first with blank start and live waiting duration", () => {
  const record = {
    ...queued,
    id: "rec-b",
    requestId: "youngest",
    queuedAt: new Date(now - 15_000).toISOString(),
    queue: { position: 2 },
  };
  const { id, target, status } = record;
  const younger = projectSession({ id, target, status }, record);
  const ui = createDashboard({
    columns: ["alias", "status", "started", "duration"],
  });
  const draw = (time: number) =>
    Bun.stripANSI(ui.render([younger, queued, done], "Offline", 92, 22, time));
  const frame = draw(now);
  expect(frame.indexOf("oldest")).toBeLessThan(frame.indexOf("youngest"));
  expect(frame).toMatch(/oldest +[◌o] WAIT +2m 5s/);
  expect(frame).toMatch(/youngest +[◌o] WAIT #2 +15s/);
  expect(draw(now + 1000)).toMatch(/oldest +[◌o] WAIT +2m 6s/);
});

test("starts elapsed time at admission and keeps legacy start and finish times", () => {
  const admitted = {
    ...queued,
    status: "running",
    runStartedAt: new Date(now - 25_000).toISOString(),
  };
  const ui = createDashboard({
    dateTimeFormat: "en-US",
    columns: ["alias", "started", "duration"],
  });
  const row = (session: MonitorSession) =>
    selectedRow(Bun.stripANSI(ui.render([session], "Offline", 90, 22, now)));
  expect(row(admitted)).toContain(local(admitted.runStartedAt));
  expect(row(admitted)).toMatch(/25s/);
  expect(
    row({
      ...admitted,
      status: "completed",
      finishedAt: new Date(now - 5000).toISOString(),
    }),
  ).toMatch(/20s/);
  expect(row(active)).toContain(local(active.startedAt));
  expect(row(active)).toMatch(/1m 5s/);
  expect(row(done)).toContain(local(done.startedAt));
  expect(row(done)).toMatch(/17s/);
});

test("projects and renders run timing for interrupted sessions", () => {
  const base = {
    ...queued,
    status: "interrupted",
    finishedAt: new Date(now).toISOString(),
  };
  const admission = new Date(now - 25000).toISOString();
  for (const [fields, start, duration] of [
    [{ runStartedAt: null }, undefined, undefined],
    [{ runStartedAt: admission }, admission, "25s"],
    [{}, base.startedAt, "2m 5s"],
  ] as const) {
    const session = projectSession(
      { id: base.id, target: base.target, status: base.status },
      { ...base, ...fields },
    );
    expect(session.runStartedAt).toBe(
      "runStartedAt" in fields ? fields.runStartedAt : undefined,
    );
    const ui = createDashboard({
      dateTimeFormat: "en-US",
      columns: ["alias", "started", "duration"],
    });
    const draw = () =>
      Bun.stripANSI(ui.render([session], "Offline", 230, 30, now));
    const row = selectedRow(draw());
    ui.key("right");
    const detail = draw();
    if (start && duration) {
      expect(row).toContain(local(start));
      expect(row).toContain(duration);
      expect(detail).toContain("Started");
      expect(detail).toContain(`Duration ${duration}`);
    } else {
      expect(row.trimEnd()).toMatch(/oldest +│$/);
      expect(detail).not.toMatch(/Started|Duration/);
      expect(detail).toContain("Waited 2m 5s");
    }
  }
});

test("details use live wait, recorded slot wait and admission time, in that order", () => {
  const ui = screen();
  const runStartedAt = new Date(now - 25_000).toISOString();
  const record = {
    ...queued,
    status: "running",
    runStartedAt,
    timing: { slotWaitMs: 15_000, queueWaitMs: 333_000 },
  };
  const { id, target, status } = record;
  const session = { id, target, status };
  ui.draw([queued]);
  ui.key("right");
  const waiting = ui.draw([queued], 230);
  expect(waiting).toMatch(/Queued 3:02:00 AM +Waiting 2m 5s/);
  expect(waiting).not.toMatch(/Waited|Started/);
  const admitted = ui.draw([projectSession(session, record)], 230);
  expect(admitted).toMatch(/Queued 3:02:00 AM +Waited 15s +Started 3:03:40 AM/);
  expect(admitted).toContain("Duration 25s");
  const fallback = projectSession(session, {
    ...record,
    timing: { queueWaitMs: 333_000 },
  });
  expect(ui.draw([fallback], 230)).toContain("Waited 1m 40s");
});

test("exports the queued cell and falls back to ASCII in a POSIX locale", () => {
  const previous = process.env.LC_ALL;
  try {
    process.env.LC_ALL = "C.UTF-8";
    expect(queuedMark).toBe("◌");
    const positioned = { ...queued, queue: { position: 3 } };
    expect(queuedCell(positioned)).toBe("◌ WAIT #3");
    expect(queuedCell(positioned, 6)).toBe("◌ WAIT");
    process.env.LC_ALL = "POSIX";
    expect(queuedCell(queued)).toBe("o WAIT");
    expect(screen().draw([queued], 150)).toContain("o WAIT");
  } finally {
    if (previous === undefined) delete process.env.LC_ALL;
    else process.env.LC_ALL = previous;
  }
});

test("lists localized dates when they fit and keeps complete clocks in compact columns", () => {
  const ui = createDashboard({
    dateTimeFormat: "en-US",
    columns: ["started", "finished"],
  });
  const startedAt = new Date(2026, 11, 2, 14, 8).toISOString();
  const finishedAt = new Date(2026, 11, 2, 16, 32).toISOString();
  const sessions = [{ ...done, startedAt, finishedAt }];
  const beforeMidnight = new Date(2026, 11, 2, 23, 59).getTime();
  const afterMidnight = new Date(2026, 11, 3, 0, 0).getTime();
  const draw = (width: number, time: number) =>
    Bun.stripANSI(ui.render(sessions, "Offline", width, 20, time));
  expect(draw(70, beforeMidnight)).toMatch(/2:08 PM +4:32 PM/);
  expect(draw(70, beforeMidnight)).not.toContain("12/02/2026");
  expect(draw(70, afterMidnight)).toMatch(
    /12\/02\/2026 · 2:08 PM +12\/02\/2026 · 4:32 PM/,
  );
  expect(draw(26, afterMidnight)).toMatch(/2:08 PM +4:32 PM/);
});

test("shows local times, live and frozen durations, and workdir suffixes on both sections", () => {
  const running = {
    ...active,
    acpSessionId: "acp-0123456789abcdef-run01",
    finishedAt: done.finishedAt,
    cwd: "/example/projects/catalog/.worktrees/worktree-界",
  };
  const completed = { ...done, cwd: "/tmp/log" };
  const missing = {
    ...done,
    id: "rec-unknown",
    acpSessionId: "acp-na",
    startedAt: undefined,
    finishedAt: "invalid",
  };
  const sessions = [running, completed, missing];
  for (const width of [150, 160, 170]) {
    const ui = createDashboard({ dateTimeFormat: "en-US" });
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
        /ACP (?:SESSION|ID) +ALIAS +PROJECT +HARNESS +STATUS +MODEL +EFFORT +DISPATCHER +STARTED +FINISHED +DURATION +TARGET CWD/.test(
          line,
        ),
      ),
    ).toHaveLength(2);
    expect(selectedRow(initial.join("\n"))).toMatch(
      new RegExp(
        `› acp-[a-z0-9]*…[a-z0-9-]*run01 .* ${local(running.startedAt)} +— +1m 5s +….*worktree-界 +│$`,
      ),
    );
    expect(selectedRow(later.join("\n"))).toMatch(/run01 .* — +1m 17s +…/);
    const updated = session(initial, completed.acpSessionId);
    expect(updated).toMatch(
      new RegExp(
        `acp-a .* ${local(done.startedAt)} +${local(done.finishedAt)} +17s +/tmp/log +│$`,
      ),
    );
    expect(session(later, completed.acpSessionId)).toBe(updated);
    expect(session(initial, missing.acpSessionId)).toMatch(
      /acp-na .* — +— +— +— +│$/,
    );
    for (const line of [...initial, ...later])
      expect(Bun.stringWidth(line)).toBe(width);
  }
});

test("prioritizes project beside harness and keeps ACP identity on compact screens", () => {
  const running = {
    ...active,
    requestId: "review-parser",
    cwd: "/tmp/target-worktree",
    target: "codex",
  };
  const ui = screen();
  for (const width of [64, 78, 80, 84]) {
    const compact = ui.draw([running], width, 18);
    expect(compact).toMatch(
      /ACP (?:SESSION|ID) +ALIAS +PROJECT +HARNESS +STAT(?:US)? /,
    );
    expect(selectedRow(compact)).toMatch(
      /acp-z +review-parser +catalog +codex +(?:RUN|● running|running)/,
    );
  }
  expect(selectedRow(ui.draw([running], 32, 18))).toMatch(/acp-z +codex +RUN/);
});

test("marks quiet sessions on clock redraw at five minutes", () => {
  const ui = createDashboard();
  const session = {
    ...active,
    lastActivityAt: new Date(now).toISOString(),
  };
  const draw = (elapsed: number) =>
    selectedRow(
      Bun.stripANSI(ui.render([session], "Offline", 130, 20, now + elapsed)),
    );
  expect(draw(299_999)).toContain("running");
  expect(draw(299_999)).not.toContain("quiet");
  expect(draw(300_000)).toContain("quiet 5m");
  expect(draw(420_000)).toContain("quiet 7m");
  ui.key("right");
  const details = Bun.stripANSI(
    ui.render([session], "Offline", 130, 20, now + 420_000),
  );
  expect(details).toMatch(/Status +running/);
  expect(details).not.toContain("quiet");
});

test("fits quiet status at narrow widths with the interrupt count", () => {
  const session = {
    ...active,
    lastActivityAt: new Date(now - 420_000).toISOString(),
  };
  const ui = screen();
  expect(selectedRow(ui.draw([session], 32))).toMatch(/\bq7m\b/);
  const interrupted = { ...session, interrupted: [{ outcome: "redirected" }] };
  for (const [width, label] of [
    [32, /\bq[↻~]1/],
    [130, /quiet 7m [↻~]1/],
  ] as const) {
    const frame = ui.draw([interrupted], width);
    expect(selectedRow(frame)).toMatch(label);
    expect(
      frame.split("\n").every((line) => Bun.stringWidth(line) === width),
    ).toBe(true);
  }
});

test("shows quiet for eligible members and excludes other statuses and group summaries", () => {
  const lastActivityAt = new Date(now - 420_000).toISOString();
  const ui = screen();
  for (const session of [
    done,
    queued,
    { ...active, status: "failed" },
    { ...active, status: "interrupted" },
    { ...active, status: "unknown" },
    { ...active, permissionPending: true as const },
  ]) {
    expect(ui.draw([{ ...session, lastActivityAt }], 130)).not.toContain(
      "quiet",
    );
  }
  const member = {
    ...active,
    group: { id: "sample-group", label: "sample-member", index: 1, size: 2 },
    lastActivityAt,
  };
  const frame = ui.draw([member], 130);
  expect(frame).toMatch(/sample-member[^\n]*quiet 7m/);
  expect(frame).not.toMatch(/sample-group[^\n]*quiet/);
});

test("fits the optional context column and leaves automatic layouts unchanged", () => {
  const ui = createDashboard({ columns: ["session", "harness", "context"] });
  const running = { ...active, contextWindow: { used: 366, size: 1000 } };
  for (const [width, heading] of [
    [21, "CTX"],
    [23, "CTX"],
    [28, "CONTEXT"],
    [124, "CONTEXT"],
  ] as const) {
    const frame = Bun.stripANSI(
      ui.render([running, done], "Offline", width, 20, now),
    );
    expect(frame).toContain(heading);
    if (heading === "CTX") expect(frame).not.toContain("CONTEXT");
    expect(selectedRow(frame)).toMatch(/acp-z[^\n]*37%/);
    expect(frame).toMatch(/acp-a[^\n]*—/);
    expect(
      frame.split("\n").every((line) => Bun.stringWidth(line) === width),
    ).toBe(true);
  }
  const defaults = screen();
  for (const width of [78, 124]) {
    expect(defaults.draw([running, done], width)).toBe(
      defaults.draw([active, done], width),
    );
  }
});

test("shows context for group members and a dash for the group summary", () => {
  const ui = createDashboard({ columns: ["session", "context"] });
  const member = {
    ...active,
    group: { id: "sample-group", label: "sample-member", index: 1, size: 2 },
    contextWindow: { used: 80, size: 100 },
  };
  const draw = () =>
    Bun.stripANSI(ui.render([member], "Offline", 124, 20, now));
  const automatic = screen();
  expect(automatic.draw([member], 124)).not.toContain("CONTEXT");
  expect(draw()).toMatch(/sample-group[^\n]*—/);
  expect(draw()).toMatch(/sample-member[^\n]*80%/);
  ui.key("left");
  expect(draw()).not.toContain("80%");
});

test("shows adapter cost in the context header and keeps list output identical", () => {
  const contextWindow = { used: 45606, size: 1000000 };
  const running = projectSession(active, {
    ...active,
    contextWindow: {
      ...contextWindow,
      cost: { amount: 0.00421, currency: "uSd" },
    },
  });
  for (const width of [32, 124]) {
    const ui = screen();
    const list = ui.draw([running], width, 30);
    const withoutCost = { ...running, contextWindow };
    expect(list).toBe(ui.draw([withoutCost], width, 30));
    ui.key("right");
    ui.draw([running], width, 30);
    ui.key("home");
    const detail = ui.draw([running], width, 30);
    expect(detail.replace(/[│\s]+/gu, " ")).toMatch(/tokens · 0\.00421 uSd/);
    expect(
      detail.split("\n").every((line) => Bun.stringWidth(line) === width),
    ).toBe(true);
    for (const cost of [undefined, { amount: -1, currency: "uSd" }]) {
      const without = projectSession(active, {
        ...active,
        contextWindow: { ...contextWindow, cost },
      });
      expect(ui.draw([without], width, 30)).not.toContain("uSd");
    }
  }
});

test("colors context at the usage thresholds and gives focus precedence", () => {
  const original = process.env.NO_COLOR;
  try {
    delete process.env.NO_COLOR;
    for (const [used, percent, tone] of [
      [799, "80%", "1;96"],
      [800, "80%", "93"],
      [949, "95%", "93"],
      [950, "95%", "91"],
    ] as const) {
      const session = { ...active, contextWindow: { used, size: 1000 } };
      const ui = createDashboard({ columns: ["session", "context"] });
      expect(ui.render([session], "Offline", 78, 20, now)).toContain(
        `\x1b[${tone}m${percent}\x1b[0m`,
      );
    }
    const ui = createDashboard({ columns: ["context", "status"] });
    const session = { ...active, contextWindow: { used: 100, size: 100 } };
    const frame = ui.render([session], "Offline", 78, 20, now);
    expect(frame).toContain("\x1b[1;4;96m100%\x1b[0m");
    expect(frame).not.toContain("\x1b[91m100%\x1b[0m");
    expect(session.status).toBe("running");
  } finally {
    if (original === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = original;
  }
});

test("shows model and effort by default as space permits, with placeholders for old records", () => {
  const running = { ...active, model: "sample-v1", target: "codex" };
  const ui = screen();
  for (const width of [46, 64, 160]) {
    const frame = ui.draw([running, done], width, 25);
    expect(frame.match(/MODEL +EFFORT/g)).toHaveLength(2);
    expect(selectedRow(frame)).toMatch(/sample-v1 +medium/);
    const finishedRow = frame.split("\n").find((row) => row.includes("acp-a"));
    expect(finishedRow).toMatch(/(?:DONE|completed) +— +—/);
    expect(
      frame.split("\n").every((row) => Bun.stringWidth(row) === width),
    ).toBe(true);
  }
  const smallest = ui.draw([running, done], 32);
  expect(smallest).not.toMatch(/MODEL|EFFORT/);
  expect(selectedRow(smallest)).toMatch(/acp-z +codex +RUN/);

  ui.key("down");
  ui.key("right");
  const detail = ui.draw([running, done], 46, 25);
  expect(detail).toMatch(/Model +—/);
  expect(detail).toMatch(/Effort +—/);
  expect(detail).not.toContain("Confirmed model");
});

test("a legacy record shows an unknown origin and a pending ACP ID independently of its alias and target cwd", () => {
  const dashboard = createDashboard({
    columns: ["session", "alias", "project", "directory"],
  });
  const session: MonitorSession = {
    id: "taube-legacy",
    target: "codex",
    status: "running",
    requestId: "review-parser",
    cwd: "/target/parser",
  };
  const draw = (records: MonitorSession[]) =>
    Bun.stripANSI(dashboard.render(records, "Offline", 100, 30, now));
  const frame = draw([session]);
  expect(frame).toMatch(/ACP SESSION +ALIAS +PROJECT +TARGET CWD/);
  expect(selectedRow(frame)).toMatch(
    /› — +review-parser +unknown +\/target\/parser/,
  );
  expect(frame).not.toContain(session.id);
  dashboard.key("right");
  const detail = draw([session]);
  expect(detail).toMatch(/ACP session +—/);
  expect(detail).toMatch(/Taube ID +taube-legacy/);
  expect(detail).toMatch(/Project +unknown/);
  expect(detail).toMatch(/Invocation cwd +unknown/);
  expect(detail).toMatch(/Target cwd +\/target\/parser/);
  dashboard.key("left");
  expect(selectedRow(draw([{ ...session, requestId: undefined }]))).toMatch(
    /› — +— +unknown/,
  );
});

test("batched keys and refreshes follow the selected ID through reordering and removal", () => {
  const ui = screen();
  ui.draw();
  ui.key("down");
  ui.key("enter");
  expect(ui.draw()).toMatch(/Taube ID +rec-a/);
  ui.key("left");
  const extra = { ...active, id: "rec-b", requestId: "req-b" };
  const changed: MonitorSession[] = [
    extra,
    { ...active, status: "completed" },
    { ...done, status: "running" },
  ];
  expect(selectedRow(ui.draw(changed))).toContain("acp-a");
  ui.key("j");
  ui.key("j");
  ui.key("k");
  expect(selectedRow(ui.draw(changed))).toContain("req-b");
  expect(selectedRow(ui.draw([changed[0], done]))).toContain("req-b");
  expect(selectedRow(ui.draw([done]))).toContain("acp-a");
  ui.key("up");
  expect(selectedRow(ui.draw([done]))).toContain("acp-a");
});

test("cycles every status while preserving overall totals and explains empty filters", () => {
  const ui = screen();
  ui.draw();
  ui.key("f");
  expect(ui.draw()).toContain("Status running");
  expect(ui.draw()).not.toContain(done.acpSessionId);
  ui.key("f");
  expect(selectedRow(ui.draw())).toContain("acp-a");
  expect(ui.draw()).toContain("1/2 visible");
  ui.key("f");
  expect(ui.draw()).toContain("Status failed");
  expect(ui.draw()).toContain("No matching sessions");
  ui.key("enter");
  ui.key("f");
  expect(ui.draw()).toContain("Status interrupted");
  ui.key("f");
  const waiting = ui.draw([queued, active, done]);
  expect(waiting).toContain("Status queued");
  expect(waiting).toContain("WAIT");
  expect(waiting).toContain("1/3 visible");
  expect(waiting).not.toContain(active.acpSessionId);
  expect(waiting).not.toContain(done.acpSessionId);
  ui.key("f");
  expect(ui.draw()).toContain("Status worktree");
  ui.key("f");
  expect(ui.draw()).not.toContain("visible");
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
    ["Alias", active.requestId],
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
    acpSessionId: `acp-${i}`,
  }));
  ui.draw(data, 32, 6);
  for (let i = 0; i < 8; i++) ui.key("j");
  const scrolled = ui.draw(data, 32, 6);
  expect(selectedRow(scrolled)).toContain("acp-8");
  expect(scrolled).not.toContain("acp-0");
  ui.key("enter");
  ui.draw(data, 32, 6);
  for (let i = 0; i < 20; i++) ui.key("down");
  const started = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  expect(ui.draw(data, 32, 6)).toContain(
    started.format(new Date(active.startedAt)),
  );
  ui.key("escape");
  expect(selectedRow(ui.draw(data, 32, 6))).toContain("acp-8");
});

test("sanitizes all displayed metadata and emits only dashboard colors", () => {
  const unsafe =
    "x\x1b[2J\u009b31m\x1b]0;hidden-title\x07\r\n\t\b\u007f\u0085\u061c\u200f\u202e\u2066\u2029y";
  const record = {
    ...active,
    id: unsafe,
    acpSessionId: unsafe,
    dispatcherProject: unsafe,
    dispatcherCwd: unsafe,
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
    acpSessionId: wide,
    dispatcherProject: wide,
    target: wide,
    requestId: wide,
    model: wide,
    cwd: wide,
  };
  const ui = createDashboard();
  const boundaryWidths = new Set([
    1, 2, 5, 6, 12, 23, 24, 31, 32, 48, 52, 74, 84,
  ]);
  for (let width = 1; width <= 160; width++) {
    const heights = boundaryWidths.has(width)
      ? [1, 2, 3, 4, 5, 6, 7, 12, 24]
      : [24];
    for (const height of heights) {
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
  expect(ui.draw(data)).toContain("Active sessions  5");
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
    "c clear",
  ])
    expect(frame).toContain(label);
  ui.key("enter");
  expect(ui.draw(data)).toMatch(/Taube ID +rec-match/);
  ui.key("escape");
  ui.key("c");
  const cleared = ui.draw(data);
  expect(cleared).not.toContain("visible");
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
    ["h", ["Harness alpha", "Harness gamma", "Active sessions  3"]],
    ["d", ["Dispatcher east", "Dispatcher west", "Active sessions  3"]],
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
  expect(ui.draw(updated)).not.toContain("visible");
});

test("edits live, treats command keys as text and restores an accepted search and its selection", () => {
  const ui = screen();
  const data = [
    {
      ...active,
      id: "rec-1",
      acpSessionId: "acp-1",
      requestId: "request-hfdcq",
    },
    {
      ...active,
      id: "rec-2",
      acpSessionId: "acp-2",
      requestId: "request-hfdcq-b",
    },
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
  expect(selectedRow(restored)).toContain("acp-2");
  ui.key("/");
  ui.key("backspace");
  ui.key("enter");
  expect(ui.draw(data)).toMatch(/Search hfdc\s/);
  ui.key("c");
  expect(ui.draw(data)).not.toContain("Search hfdc");
});

test("searches the full ACP ID, Taube ID, alias, dispatcher and harness case-insensitively", () => {
  const ui = screen();
  const data = [active, done];
  ui.draw(data);
  for (const query of ["Cp-Z", "Ec-Z", "QuEsT-01", "Le-RoUtEr", "Le-WoRkEr"]) {
    ui.key("/");
    ui.key(`text:${query}`);
    expect(ui.draw(data)).toContain("1/2 visible");
    expect(selectedRow(ui.draw(data, 120))).toContain("acp-z");
    ui.key("escape");
    expect(ui.draw(data)).not.toContain("visible");
  }
  ui.key("?");
  const help = ui.draw(data, 84, 55);
  expect(help).toMatch(
    /Search ACP ID, Taube ID, alias, caller, dispatcher or[\s\S]*harness/,
  );
  expect(help).toContain("Clear all filters");
});

test("filters and searches exact caller conversations independently of dispatcher and invocation", () => {
  const ui = createDashboard({
    columns: ["caller", "dispatcher", "project", "directory"],
  });
  const rows: MonitorSession[] = [
    {
      ...active,
      dispatcherProject: undefined,
      dispatcherCwd: "/invocation/catalog-tools",
      cwd: "/target/parser",
      caller: {
        host: "claude",
        conversationId: "sample-alpha",
        source: "detected",
      },
    },
    {
      ...active,
      id: "rec-y",
      caller: {
        host: "claude",
        conversationId: "sample-beta",
        source: "provided",
      },
    },
    {
      ...active,
      id: "rec-x",
      dispatcher: "claude:sample-alpha",
      caller: { source: "unknown" },
    },
  ];
  const render = () => Bun.stripANSI(ui.render(rows, "Offline", 120, 35, now));
  expect(render()).toMatch(/CALLER +DISPATCHER +PROJECT +TARGET CWD/);
  expect(render()).toMatch(
    /claude:sample-alpha +example-router +catalog-tools +\/target\/parser/,
  );
  ui.key("a");
  expect(render()).toContain("1/3 visible");
  expect(render()).not.toContain("sample-beta");
  ui.key("right");
  const detail = render();
  expect(detail).toMatch(/Caller host +claude/);
  expect(detail).toMatch(/Caller ID +sample-alpha/);
  expect(detail).toMatch(/Caller source +detected/);
  expect(detail).toMatch(/Dispatcher +example-router/);
  expect(detail).toMatch(/Invocation cwd +\/invocation\/catalog-tools/);
  expect(detail).toMatch(/Target cwd +\/target\/parser/);
  ui.key("left");
  ui.key("a");
  expect(render()).toContain("sample-beta");
  ui.key("a");
  expect(render()).toMatch(/unknown +claude:sample-alpha/);
  ui.key("right");
  expect(render()).toMatch(/Caller host +unknown/);
  expect(render()).toMatch(/Caller source +unknown/);
  expect(render()).not.toContain("Caller ID");
  ui.key("left");
  ui.key("c");
  ui.key("/");
  ui.key("text:sample-beta");
  expect(render()).toContain("1/3 visible");
  expect(render()).not.toContain("sample-alpha");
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
      acpSessionId: `acp-${i}`,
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
  expect(selectedRow(ui.draw(data, 42, 12))).toContain("acp-173");
});

test("a status change keeps focus on its Taube ID across targets and sections with the same ACP ID and alias", () => {
  const ui = screen();
  const other = { ...active, id: "rec-b", target: "second" };
  const initial = [active, done, other];
  ui.draw(initial);
  ui.key("down");
  ui.key("enter");
  expect(ui.draw(initial)).toMatch(/Taube ID +rec-z/);
  const updated: MonitorSession[] = [
    {
      ...active,
      status: "failed",
      finishedAt: new Date(2026, 0, 2, 3, 4, 4).toISOString(),
      exitCode: 1,
    },
    done,
    other,
  ];
  const details = ui.draw(updated);
  expect(details).toMatch(/Taube ID +rec-z/);
  expect(details).toMatch(/Status +failed/);
  ui.key("escape");
  const [activeRows, finishedRows] = ui
    .draw(updated, 120)
    .split("Finished sessions");
  expect(selectedRow(activeRows)).toBe("");
  expect(selectedRow(finishedRows)).toMatch(/acp-z .*failed/);
  ui.key("up");
  expect(selectedRow(ui.draw(updated, 120))).toMatch(
    /acp-z .*second +● running/,
  );
});

test("finished sessions sort by finish instant across days and time zones, then unknowns", () => {
  const data: MonitorSession[] = [
    { ...done, id: "rec-a", acpSessionId: "acp-a", finishedAt: undefined },
    {
      ...done,
      id: "rec-b",
      acpSessionId: "acp-b",
      finishedAt: "2026-01-01T23:59:00Z",
      status: "interrupted",
    },
    {
      ...done,
      id: "rec-c",
      acpSessionId: "acp-c",
      finishedAt: "2026-01-02T01:05:00+02:00",
      status: "failed",
    },
    {
      ...done,
      id: "rec-d",
      acpSessionId: "acp-d",
      finishedAt: "2026-01-02T00:01:00Z",
    },
    { ...done, id: "rec-e", acpSessionId: "acp-e", finishedAt: "invalid" },
    { ...active, startedAt: undefined },
  ];
  const [activeRows, finishedRows] = screen()
    .draw(data, 150)
    .split("Finished sessions");
  expect(selectedRow(activeRows)).toMatch(/› acp-z .* — +— +— +— +│$/);
  expect(finishedRows.match(/acp-[a-z]/g)).toEqual([
    "acp-d",
    "acp-b",
    "acp-c",
    "acp-a",
    "acp-e",
  ]);
  expect(finishedRows).toMatch(/acp-b .*interrupted/);
  expect(finishedRows).toMatch(/acp-c .*failed/);
  expect(finishedRows).toMatch(/acp-a .* — +— +— +│$/m);
  expect(finishedRows).toMatch(/acp-e .* — +— +— +│$/m);
});

test("busy sections share rows and scroll independently at normal and narrow sizes", () => {
  const data = Array.from({ length: 20 }, (_, i) => {
    const n = String(i).padStart(2, "0");
    return [
      { ...active, id: `rec-run-${n}`, acpSessionId: `run-${n}` },
      { ...done, id: `rec-end-${n}`, acpSessionId: `end-${n}` },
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

test("pages through a filtered list using the rows visible after each resize", () => {
  const data = Array.from({ length: 60 }, (_, i) => {
    const id = `run-${String(i).padStart(2, "0")}`;
    return { ...active, id, acpSessionId: id, requestId: i % 2 ? "keep" : "" };
  });
  const ui = screen();
  ui.draw(data);
  ui.key("/");
  ui.key("text:keep");
  ui.key("end");
  ui.key("enter");
  const draw = (width: number, height: number) => ui.draw(data, width, height);
  const tall = draw(100, 24);
  const tallPage = tall.match(/run-\d+/g)?.length ?? 0;
  expect(tallPage).toBeGreaterThan(1);
  expect(tall).toContain(`1–${tallPage} of 30`);
  expect(selectedRow(tall)).toContain("run-01");
  ui.key("pagedown");
  expect(selectedRow(draw(100, 24))).toContain(data[1 + 2 * tallPage].id);

  const short = draw(32, 12);
  const shortPage = short.match(/run-\d+/g)?.length ?? 0;
  expect(shortPage).toBeGreaterThan(0);
  expect(shortPage).toBeLessThan(tallPage);
  ui.key("pageup");
  expect(selectedRow(draw(32, 12))).toContain(
    data[1 + 2 * (tallPage - shortPage)].id,
  );
  ui.key("end");
  ui.key("pagedown");
  expect(selectedRow(draw(32, 12))).toContain("run-59");
  ui.key("home");
  ui.key("pageup");
  expect(selectedRow(draw(32, 12))).toContain("run-01");
  draw(0, 0);
  ui.key("pagedown");
  expect(selectedRow(draw(32, 12))).toContain("run-03");
});

test("batched page keys use the section that holds the selection on each key", () => {
  const data = Array.from({ length: 40 }, (_, i) => {
    const id = `session-${String(i).padStart(2, "0")}`;
    return { ...(i < 2 ? active : done), id, acpSessionId: id };
  });
  const ui = screen();
  const [running, finished] = ui.draw(data).split("Finished sessions");
  expect(running.match(/session-\d+/g)).toHaveLength(2);
  const finishedPage = finished.match(/session-\d+/g)?.length ?? 0;
  expect(finishedPage).toBeGreaterThan(2);
  ui.key("down");
  ui.key("pagedown");
  ui.key("pagedown");
  const pagedId = data[3 + finishedPage].id;
  expect(selectedRow(ui.draw(data))).toContain(pagedId);
  const updated = data.slice(1);
  expect(selectedRow(ui.draw(updated))).toContain(pagedId);
  ui.key("pageup");
  ui.key("pageup");
  expect(selectedRow(ui.draw(updated))).toContain("session-01");

  ui.draw(updated, 32, 1);
  ui.key("pagedown");
  ui.key("pagedown");
  expect(selectedRow(ui.draw(updated, 32, 1))).toContain("session-03");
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
  expect(selectedRow(draw())).toContain(done.acpSessionId);
  ui.key("right");
  ui.key("left");
  ui.key("left");
  expect(selectedRow(draw())).toContain(done.acpSessionId);
});

test("clicks the session at its rendered coordinates after filtering, scrolling and resizing", () => {
  const ui = createDashboard();
  const sessions = Array.from({ length: 35 }, (_, i) => ({
    ...done,
    id: `record-${i}`,
    acpSessionId: `session-${String(i).padStart(2, "0")}`,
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
  expect(ui.inspectedSessionId()).toBe(
    sessions.find((s) => s.acpSessionId === id)?.id,
  );
  const firstPage = draw(58, 8);
  ui.mouse({ kind: "wheelUp", x: 4, y: 4 });
  expect(draw(58, 8)).not.toBe(firstPage);
  ui.mouse({ kind: "wheelDown", x: 4, y: 4 });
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
  expect(frame.match(/TARGET CWD +DURATION +ACP SESSION/g)).toHaveLength(2);
  for (const heading of ["HARNESS", "DISPATCHER", "STATUS", "MODEL", "EFFORT"])
    expect(frame).not.toContain(heading);
  expect(selectedRow(frame)).toMatch(/\/work\/catalog-check +1m 5s +acp-z/);
  const small = render(14);
  expect(selectedRow(small)).toContain("…");
  expect(small).not.toContain("RUN");
  for (let width = 1; width <= 160; width++)
    expect(
      render(width)
        .split("\n")
        .every((row) => Bun.stringWidth(row) <= width),
    ).toBe(true);
  render(100);
  ui.key("right");
  expect(render(100)).toMatch(/Harness +example-worker/);
});

test("section counts describe their viewport and spacing stays outside session hit targets", () => {
  const ui = createDashboard();
  const data = Array.from({ length: 20 }, (_, i) => ({
    ...active,
    id: `record-${String(i).padStart(2, "0")}`,
    acpSessionId: `run-${String(i).padStart(2, "0")}`,
    requestId: undefined,
  }));
  const sessions = [...data, done];
  for (const [width, height] of [
    [112, 16],
    [32, 12],
    [160, 30],
  ]) {
    const lines = Bun.stripANSI(
      ui.render(sessions, "Offline", width, height, now),
    ).split("\n");
    const start = lines.findIndex((line) => line.includes("Active sessions"));
    const end = lines.findIndex((line) => line.includes("Finished sessions"));
    const activeRows = lines
      .slice(start + 1, end)
      .filter((line) => /run-\d\d/.test(line));
    expect(activeRows.length).toBeGreaterThan(0);
    const positions = activeRows.map(
      (row) => Number(row.match(/run-(\d+)/)?.[1]) + 1,
    );
    expect(lines[start]).toContain(
      activeRows.length < data.length
        ? `${positions[0]}–${positions.at(-1)} of 20`
        : "20  ─",
    );
    expect(lines[end]).toContain("Finished sessions  1");
    if (height >= 14) expect(lines[end - 1]).toMatch(/^│ +│$/u);
    for (let i = 0; i <= end; i++) {
      if (/run-\d\d/.test(lines[i])) continue;
      ui.mouse({ kind: "click", x: 4, y: i + 1 });
      expect(ui.inspectedSessionId()).toBeUndefined();
    }
    const last = lines.findIndex((line) => line.includes(done.acpSessionId));
    expect(last).toBeGreaterThan(end);
    for (const x of [1, 2, width - 1, width]) {
      ui.mouse({ kind: "click", x, y: last + 1 });
      expect(ui.inspectedSessionId()).toBeUndefined();
    }
    ui.mouse({ kind: "click", x: width - 2, y: last + 1 });
    expect(ui.inspectedSessionId()).toBe(done.id);
    ui.key("left");
    ui.key("up");
  }
});

test("focus and the four statuses remain legible without ANSI styling", () => {
  const sessions: MonitorSession[] = [
    active,
    done,
    { ...done, id: "failure", acpSessionId: "acp-f", status: "failed" },
    { ...done, id: "stop", acpSessionId: "acp-s", status: "interrupted" },
  ];
  const ui = createDashboard();
  const draw = (width: number) =>
    ui.render(sessions, "Offline", width, 18, now);
  const original = process.env.NO_COLOR;
  try {
    delete process.env.NO_COLOR;
    const color = draw(120);
    expect(color).toContain("\x1b[1;4;96macp-z\x1b[0m");
    expect(color).not.toContain("\x1b[7m");
    expect(color).toContain("\x1b[96m● running\x1b[0m");
    process.env.NO_COLOR = "1";
    expect(draw(120)).toBe(Bun.stripANSI(color));
    expect(draw(120)).toContain("1 completed · 1 failed · 1 interrupted");
    for (const [full, short] of [
      ["● running", "RUN"],
      ["✓ completed", "DONE"],
      ["! failed", "FAIL"],
      ["– interrupted", "STOP"],
    ]) {
      expect(draw(120)).toContain(full);
      expect(draw(32)).toContain(short);
    }
    ui.key("down");
    expect(selectedRow(draw(32))).toMatch(/› acp-f .*FAIL/);
  } finally {
    if (original === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = original;
  }
});

test("only the displayed settings shortcut opens settings after a resize or search", () => {
  const ui = createDashboard();
  const draw = (width: number) =>
    Bun.stripANSI(ui.render([active], "Offline", width, 16, now))
      .split("\n")
      .at(-1) ?? "";
  const click = (x: number) => ui.mouse({ kind: "click", x, y: 16 });
  for (const width of [140, 80, 32, 31, 48]) {
    const footer = draw(width);
    const start = footer.indexOf("F2 settings") + 1;
    if (width < 32) {
      expect(start).toBe(0);
      expect(click(width)).toBeUndefined();
    } else {
      expect(start).toBe(width - "F2 settings".length + 1);
      expect(click(start - 1)).toBeUndefined();
      expect(click(start)).toBe("settings");
      expect(click(width)).toBe("settings");
      expect(click(width + 1)).toBeUndefined();
    }
    expect(Bun.stringWidth(footer)).toBe(width);
  }
  ui.key("/");
  expect(draw(48)).toContain("Search /");
  expect(click(48)).toBeUndefined();
});

test("uses a second shortcut column when the dialog is wide enough", () => {
  const ui = createDashboard();
  ui.key("?");
  const draw = (width: number) =>
    Bun.stripANSI(ui.render([], "Offline", width, 34, now));
  expect(draw(110)).toMatch(/Navigation +List filters/);
  expect(draw(70)).not.toMatch(/Navigation +List filters/);
});

test("centers Help over a live dashboard and isolates the background controls", () => {
  const ui = createDashboard();
  const width = 92;
  const height = 28;
  let source = "Initial watch";
  let sessions: MonitorSession[] = [active, done];
  const draw = () =>
    Bun.stripANSI(ui.render(sessions, source, width, height, now));
  draw();
  ui.key("/");
  ui.key("text:example");
  ui.key("enter");
  ui.key("down");
  const selected = selectedRow(draw());
  expect(selected).toContain(done.acpSessionId);
  const sessionRow = draw().split("\n").indexOf(selected) + 1;
  ui.key("?");

  const frame = draw();
  const lines = frame.split("\n");
  const top = lines.findIndex((line) => line.includes("╭─ Keyboard help"));
  const left = lines[top].indexOf("╭─ Keyboard help");
  const right = lines[top].indexOf("╮", left);
  const bottom = lines.findIndex((line, i) => i > top && line[left] === "╰");
  expect(left).toBeGreaterThan(0);
  expect(left + right).toBe(width - 1);
  expect(top + bottom).toBe(height - 1);
  expect(lines[bottom - 1].slice(left, right + 1)).toMatch(
    /^│ Esc Close .*↑\/↓ scroll +PgUp\/PgDn page │$/,
  );
  expect(lines[0]).toContain("Initial watch");
  const closeColumn = lines[bottom - 1].indexOf("Esc Close") + 1;

  for (const key of ["/", "c", "f", "h", "d", "m", "enter", "right", "quit"])
    ui.key(key);
  expect(ui.mouse({ kind: "click", x: width, y: height })).toBeUndefined();
  ui.mouse({ kind: "click", x: 3, y: sessionRow });
  ui.mouse({ kind: "wheelDown", x: 1, y: top + 2 });
  ui.mouse({ kind: "click", x: right, y: bottom });
  expect(ui.isHelping()).toBe(true);
  expect(ui.isSearching()).toBe(false);
  expect(ui.inspectedSessionId()).toBeUndefined();
  expect(draw()).toBe(frame);

  ui.mouse({ kind: "wheelDown", x: left + 3, y: top + 3 });
  expect(draw()).not.toContain("│ Navigation");
  ui.mouse({ kind: "wheelUp", x: left + 3, y: top + 3 });
  expect(draw()).toBe(frame);
  // The Monitor group starts just past the second page.
  ui.key("pagedown");
  ui.key("down");
  ui.key("down");
  expect(draw()).toMatch(/│ Esc +Close help or details/);
  ui.key("up");
  ui.key("up");
  ui.key("pageup");
  expect(draw()).toBe(frame);
  ui.key("end");
  expect(draw()).toMatch(/│ Wheel +Move selection or scroll details and help/);
  ui.key("home");
  expect(draw()).toBe(frame);

  source = "Watch reconnected";
  sessions = [
    { ...active, id: "new", requestId: "another-example" },
    ...sessions,
  ];
  expect(draw()).toContain("Watch reconnected");
  ui.mouse({ kind: "click", x: closeColumn, y: bottom });
  expect(ui.isHelping()).toBe(false);
  const restored = draw();
  expect(restored).toContain("3/3 visible");
  expect(restored).toContain("Search example");
  expect(selectedRow(restored)).toContain(done.acpSessionId);
  ui.key("?");
  expect(draw()).toContain("│ Navigation");
  ui.key("left");
  expect(draw()).toBe(restored);
});

test("fits Help into tiny terminals and respects color and mouse settings", () => {
  const ui = createDashboard();
  const sessions = [active, done];
  const draw = (width: number, height: number) =>
    ui.render(sessions, "Demo 界", width, height, now);
  ui.key("?");
  const noColor = process.env.NO_COLOR;
  try {
    for (const [width, height] of [
      [1, 1],
      [4, 2],
      [12, 4],
      [19, 7],
      [28, 12],
      [37, 19],
      [70, 50],
    ]) {
      delete process.env.NO_COLOR;
      const styled = draw(width, height);
      process.env.NO_COLOR = "1";
      const plain = draw(width, height);
      expect(plain).toBe(Bun.stripANSI(styled));
      const lines = plain.split("\n");
      expect(lines).toHaveLength(height);
      expect(lines.every((line) => Bun.stringWidth(line) === width)).toBe(true);
      expect(plain).toMatch(/Esc|Close|×/);
      ui.key("pagedown");
      expect(draw(width, height).split("\n")).toHaveLength(height);
    }

    ui.configure({ mouseEnabled: false });
    const lines = draw(120, 45).split("\n");
    const closeRow = lines.findIndex((line) => line.includes("Esc Close"));
    expect(closeRow).toBeGreaterThan(0);
    expect(lines[closeRow + 1]).toMatch(/╰─+╯/);
    expect(lines.join("\n")).not.toMatch(/│ Mouse|│ Wheel/);
    ui.mouse({
      kind: "click",
      x: lines[closeRow].indexOf("Esc Close") + 1,
      y: closeRow + 1,
    });
    expect(ui.isHelping()).toBe(true);
    ui.key("escape");
    expect(ui.isHelping()).toBe(false);
  } finally {
    if (noColor === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = noColor;
  }
});

test("keeps the stop hit target and status message in the current dashboard frame", () => {
  const ui = createDashboard();
  const sessions = [active, done];
  const draw = (width: number, height: number, showHelp = true) =>
    Bun.stripANSI(
      ui.render(sessions, "Offline", width, height, now, undefined, showHelp, {
        canStop: (session) => session?.id === active.id,
        message: () => "Sample stop request is pending",
      }),
    ).split("\n");
  const frame = draw(64, 15);
  expect(frame[12]).toContain("Sample stop request is pending");
  const x = frame[14].indexOf("F3 Stop") + 1;
  expect(x).toBeGreaterThan(0);
  expect(ui.mouse({ kind: "click", x: x - 1, y: 15 })).toBeUndefined();
  expect(ui.mouse({ kind: "click", x, y: 15 })).toBe("stop");
  ui.key("down");
  expect(draw(64, 15)[14]).not.toContain("F3 Stop");
  expect(ui.mouse({ kind: "click", x, y: 15 })).toBeUndefined();

  ui.key("?");
  expect(draw(64, 15, false).join("\n")).not.toContain("Keyboard help");
  expect(draw(64, 15).join("\n")).toContain("Keyboard help");
  ui.key("escape");
  ui.key("/");
  ui.key("text:sample");
  expect(draw(24, 1)).toEqual(["Search / sample▏        "]);
  expect(draw(0, 15)).toEqual([""]);
});
