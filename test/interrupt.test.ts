import { afterEach, beforeEach, expect, test } from "bun:test";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Key } from "node:readline";
import { createDashboard } from "../src/dashboard.ts";
import { interruptConfirmation } from "../src/dialog.ts";
import { readEvents } from "../src/events.ts";
import { projectSession } from "../src/monitor.ts";
import {
  commands,
  presetNames,
  resolveMonitorConfig,
} from "../src/monitor-config.ts";
import {
  createInterruptActor,
  type InterruptPlan,
  type InterruptResult,
  interruptArgs,
  interruptAvailability,
  parseInterrupt,
  unidentifiedActor,
} from "../src/session-interrupt.ts";
import { createSessionReply } from "../src/session-reply.ts";
import { createSettingsEditor } from "../src/settings-editor.ts";
import type { MonitorSession } from "../src/state/session.ts";
import { loadThemes, themeRenderer } from "../src/themes.ts";
import { createTurnReader, type Transcript, type Turn } from "../src/turns.ts";

// Recorded with a Taube main build after lorenzh/taube#235. IDs and paths are
// replaced with neutral values.
const fixtures = join(import.meta.dir, "fixtures", "taube-interrupt");
const fixture = (name: string) => join(fixtures, name);
const now = Date.parse("2026-12-08T07:30:00Z");

const environment = { ...process.env };
beforeEach(() => {
  process.env.LC_ALL = "en_US.UTF-8";
  delete process.env.NO_COLOR;
});
afterEach(() => {
  for (const name of ["LC_ALL", "NO_COLOR"]) {
    if (environment[name] === undefined) delete process.env[name];
    else process.env[name] = environment[name];
  }
});

const running: MonitorSession = {
  id: "sample-run",
  acpSessionId: "acp-sample",
  dispatcher: "lead",
  target: "codex",
  status: "running",
  startedAt: "2026-12-08T07:00:00Z",
};
const owner = { dispatcher: "lead" };

async function watchRecords(name: string) {
  const records: MonitorSession[] = [];
  // Report mode rejects unknown event types, so this also proves there are none.
  for await (const event of readEvents(
    createReadStream(fixture(name)),
    projectSession,
  ))
    records.push(
      ...(event.type === "snapshot" ? event.sessions : [event.session]),
    );
  return records;
}

// Read a recorded snapshot stream through the monitor's turn reader.
async function readTurns(session: MonitorSession, path: string) {
  const reader = createTurnReader(
    { kind: "all" },
    () => {},
    () =>
      Bun.spawn(
        [
          process.execPath,
          "-e",
          `process.stdout.write(require("node:fs").readFileSync(${JSON.stringify(path)}))`,
        ],
        { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
      ),
  );
  reader.inspect(session, [session]);
  const deadline = Date.now() + 5000;
  const lines = (await readFile(path, "utf8")).trim().split("\n");
  const last = JSON.parse(lines.at(-1) ?? "{}");
  while (Date.now() < deadline) {
    const view = reader.view;
    if (
      view?.kind === "ready" &&
      JSON.stringify(view.turns.map((turn) => turn.status)) ===
        JSON.stringify(last.turns.map((turn: Turn) => turn.status))
    )
      break;
    await Bun.sleep(10);
  }
  const view = reader.view;
  await reader.close();
  return view;
}

async function recorded(name: "redirect" | "forced-stop") {
  const session = (await watchRecords(`${name}-watch.ndjson`)).at(-1);
  if (!session) throw new Error("empty fixture");
  const view = await readTurns(session, fixture(`${name}-snapshots.ndjson`));
  if (view?.kind !== "ready") throw new Error("unreadable fixture");
  return { session, view };
}

function details(
  session: MonitorSession,
  view: Transcript,
  columns = 140,
  rows = 70,
) {
  const ui = createDashboard();
  ui.render([session], "Offline", columns, rows, now);
  ui.key("right");
  const draw = () =>
    Bun.stripANSI(
      ui.render([session], "Offline", columns, rows, now, view, true),
    );
  return { ui, draw };
}

function ready(turns: Turn[], extra = {}): Transcript {
  return { kind: "ready", sessionId: running.id, turns, ...extra };
}

function turn(number: number, extra: Partial<Turn> = {}): Turn {
  return {
    number,
    startedAt: "2026-12-08T07:00:00Z",
    finishedAt: "2026-12-08T07:00:05Z",
    status: "completed",
    stopReason: "end_turn",
    prompt: `Step ${number}`,
    response: "",
    ...extra,
  };
}

const by = (outcome: "redirected" | "forced_stop", messageId = "m-next") => ({
  messageId,
  dispatcher: "lead",
  at: "2026-12-08T07:00:04Z",
  outcome,
});

test("recorded watch streams keep a redirected run running with its count", async () => {
  const records = await watchRecords("redirect-watch.ndjson");
  const redirected = records.find((run) => run.interrupted);
  expect(redirected?.status).toBe("running");
  expect(redirected?.interrupted).toEqual([{ outcome: "redirected" }]);
  const forced = (await watchRecords("forced-stop-watch.ndjson")).at(-1);
  expect(forced?.status).toBe("interrupted");
  expect(forced?.interrupted).toEqual([{ outcome: "forced_stop" }]);

  for (const [columns, label] of [
    [140, "● running ↻1"],
    [90, "running ↻1"],
    [50, "●↻1"],
  ] as const) {
    if (!redirected) throw new Error("missing record");
    const frame = Bun.stripANSI(
      createDashboard().render([redirected], "Offline", columns, 20, now),
    );
    expect(frame).toContain(label);
    expect(frame).not.toContain("STOP");
    expect(frame).not.toContain("interrupted");
  }
});

test("the marker counts every interrupt and never shifts the list", () => {
  const twice = {
    ...running,
    interrupted: [{ outcome: "redirected" }, { outcome: "redirected" }],
  };
  const other = { ...running, id: "other", acpSessionId: "acp-other" };
  for (const columns of [24, 40, 50, 60, 76, 90, 100, 120, 140]) {
    const draw = (first: MonitorSession) =>
      Bun.stripANSI(
        createDashboard().render([first, other], "Offline", columns, 20, now),
      ).split("\n");
    const plain = draw(running);
    const marked = draw(twice);
    expect(marked.every((line) => Bun.stringWidth(line) === columns)).toBe(
      true,
    );
    // Only the redirected row differs, and every column keeps its place.
    const changed = marked.filter((line, i) => line !== plain[i]);
    expect(changed.length).toBeLessThanOrEqual(1);
    if (columns >= 40) {
      expect(changed).toHaveLength(1);
      expect(changed[0]).toContain("↻2");
      const index = marked.indexOf(changed[0]);
      const harness = changed[0].indexOf("codex");
      if (harness >= 0) expect(plain[index].indexOf("codex")).toBe(harness);
    }
  }
  const waiting = { ...twice, permissionPending: true as const };
  expect(
    Bun.stripANSI(createDashboard().render([waiting], "Offline", 50, 20, now)),
  ).toContain("⚑↻2");
});

test("finished totals count runs by their final status only", () => {
  const done = {
    ...running,
    status: "completed",
    finishedAt: "2026-12-08T07:10:00Z",
    interrupted: [{ outcome: "redirected" }],
  };
  const frame = Bun.stripANSI(
    createDashboard().render([done], "Offline", 140, 20, now),
  );
  expect(frame).toContain("1 completed");
  expect(frame).not.toContain("interrupted");
});

test("a recorded redirect shows the cancelled turn, actor, time and link", async () => {
  const { session, view } = await recorded("redirect");
  const frame = details(session, view).draw();
  expect(frame).toContain("↻ turn 1 cancelled by interrupt · redirected · 1s");
  expect(frame).toMatch(/by lead \(claude:sample-conversation\) · .*\d:25:52/);
  expect(frame).toContain("→ continued in turn 2");
  expect(frame).toContain("↻ redirects turn 1");
  expect(frame).toContain("┃ › work");
  expect(frame).toContain("⚑ Permission · Fetch · cancelled (interrupt)");
  expect(frame).not.toContain("pending");
  expect(frame).toContain("discarded · reason: interrupt");
  expect(frame).toContain("Interrupts 1 redirected turn");
  expect(frame).not.toContain("– interrupted");
});

test("a recorded forced stop shows the discarded replacement and no link", async () => {
  const { session, view } = await recorded("forced-stop");
  const frame = details(session, view).draw();
  expect(frame).toContain("■ turn 1 cancelled by interrupt · forced stop");
  expect(frame).toContain("replaces turn 1");
  expect(frame).toContain("┃ › x");
  expect(frame.match(/discarded · reason: forced_stop/g)).toHaveLength(1);
  expect(frame).not.toContain("continued in turn");
  expect(frame).not.toContain("redirects turn");
  expect(frame).toContain("Interrupts 1 forced stop");
  // A cancelled turn without output leaves no empty block before its end.
  expect(frame).toMatch(/┃ › stuck +│\n│ +│\n│ ■ turn 1/);
});

test("narrow details keep every interrupt label inside the terminal", async () => {
  for (const name of ["redirect", "forced-stop"] as const) {
    const { session, view } = await recorded(name);
    const { ui, draw } = details(session, view, 50, 20);
    let seen = "";
    for (let page = 0; page < 12; page++) {
      const frame = draw();
      expect(
        frame.split("\n").every((line) => Bun.stringWidth(line) === 50),
      ).toBe(true);
      seen += frame;
      ui.key("pageup");
    }
    expect(seen).toContain("cancelled by interrupt");
    expect(seen).toContain("by lead");
    expect(seen).toContain("reason:");
  }
});

test("a redirect links only the later turn with the interrupting message ID", () => {
  const cancelled = turn(1, {
    status: "interrupted",
    interruptedBy: by("redirected"),
  });
  const unrelated = turn(2, { messageId: "m-other" });
  const without = details(running, ready([cancelled, unrelated])).draw();
  expect(without).toContain("cancelled by interrupt");
  expect(without).not.toContain("continued in turn");
  expect(without).not.toContain("redirects turn");
  const linked = details(
    running,
    ready([cancelled, unrelated, turn(3, { messageId: "m-next" })]),
  ).draw();
  expect(linked).toContain("→ continued in turn 3");
  expect(linked).toContain("redirects turn 1");
  // A turn of another run never continues this one.
  const otherRun = details(
    running,
    ready([cancelled, turn(2, { messageId: "m-next", runId: "later" })]),
  ).draw();
  expect(otherRun).not.toContain("continued in turn");
});

test("an interrupted turn without interruptedBy is a generic interruption", () => {
  const frame = details(
    running,
    ready([turn(1, { status: "interrupted", stopReason: "cancelled" })]),
  ).draw();
  expect(frame).toContain("– interrupted · 5s");
  expect(frame).not.toContain("by interrupt");
  expect(frame).not.toMatch(/user|stopped by/i);
});

test("an unreadable interruptedBy falls back to a generic interruption", async () => {
  const dir = await mkdtemp(join(tmpdir(), "monitor-interrupt-"));
  try {
    const path = join(dir, "turns.ndjson");
    const snapshot = {
      sessionId: running.id,
      available: true,
      turns: [
        {
          ...turn(1, { status: "interrupted" }),
          interruptedBy: { outcome: "paused" },
        },
      ],
    };
    await writeFile(path, `${JSON.stringify(snapshot)}\n`);
    const view = await readTurns(running, path);
    expect(view?.kind).toBe("ready");
    expect(view?.kind === "ready" && view.turns[0].interruptedBy).toBeFalsy();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("partial output of a cancelled turn stays and collapses", () => {
  const text = ["one", "two", "three", "four", "five"].join("\n\n");
  const cancelled = turn(1, {
    status: "interrupted",
    interruptedBy: by("redirected"),
    events: [
      {
        type: "tool",
        toolCallId: "t-1",
        kind: "execute",
        title: "bun test",
        status: "in_progress",
        startedAt: "2026-12-08T07:00:01Z",
        finishedAt: null,
      },
      { type: "text", at: "2026-12-08T07:00:02Z", text },
    ],
  });
  const { ui, draw } = details(running, ready([cancelled]));
  const collapsed = draw();
  expect(collapsed).toContain("1 ↻ cancelled by interrupt");
  expect(collapsed).toContain("one");
  expect(collapsed).toMatch(/\(\+\d+ lines\)/);
  expect(collapsed).not.toContain("five");
  ui.key("enter");
  expect(draw()).toContain("five");
  ui.key("enter");
  expect(draw()).not.toContain("five");
  // Without events, the recorded response collapses the same way.
  const legacy = turn(1, {
    status: "interrupted",
    interruptedBy: by("redirected"),
    response: text,
  });
  expect(details(running, ready([legacy])).draw()).not.toContain("five");
});

test("every theme colors the interrupt state, and the symbol stays without color", async () => {
  const themes = await loadThemes();
  const session = { ...running, interrupted: [{ outcome: "redirected" }] };
  const other = { ...running, id: "a", acpSessionId: "acp-a" };
  const draw = () =>
    createDashboard().render([other, session], "Offline", 140, 20, now);
  const frame = draw();
  expect(frame).toContain("\x1b[90m↻1\x1b[0m");
  for (const name of ["dark", "light"]) {
    const colors = themes.get(name) as Record<string, string>;
    expect(colors.redirected).toMatch(/^#[0-9a-f]{6}$/);
    expect(colors.redirected).not.toBe(colors.interrupted);
    expect(colors.redirected).not.toBe(colors.failed);
    expect(themeRenderer(themes.get(name))(frame)).not.toContain("\x1b[90m");
  }
  // The default theme uses the terminal's own muted color.
  expect(themeRenderer(themes.get("default"))(frame)).toBe(frame);
  process.env.NO_COLOR = "1";
  expect(draw()).toContain("● running ↻1");
  process.env.LC_ALL = "C";
  expect(draw()).toContain("running ~1");
});

test.each([...presetNames])(
  "%s binds Interrupt and send to i in help and settings",
  (preset) => {
    const options = resolveMonitorConfig({ preset });
    expect(options.bindings.byAction.interruptReply).toEqual(["i"]);
    expect(options.bindings.byKey.get("i")).toBe(commands.interruptReply);
    const ui = createDashboard(options);
    ui.key("?");
    const help = Bun.stripANSI(ui.render([], "Offline", 84, 120, now));
    expect(help).toMatch(/│ i +Interrupt and send/);
    expect(help).toContain("TAUBE_DISPATCHER");
    const editor = createSettingsEditor({ preset });
    editor.key("Tab");
    editor.key("Tab");
    expect(Bun.stripANSI(editor.render(68, 80))).toMatch(
      /Interrupt and send +i/,
    );
  },
);

test.each([...presetNames])(
  "%s leaves Interrupt and send unbound when i is already taken",
  (preset) => {
    const bindings = { transcriptMode: "i" };
    const options = resolveMonitorConfig({ preset, bindings });
    expect(options.bindings.byAction.interruptReply).toEqual([]);
    expect(options.bindings.byKey.get("i")).toBe(commands.transcriptMode);
    const ui = createDashboard(options);
    ui.key("?");
    expect(Bun.stripANSI(ui.render([], "Offline", 84, 120, now))).toMatch(
      /│ Unbound +Interrupt and send/,
    );
    const editor = createSettingsEditor({ preset, bindings });
    editor.key("Tab");
    editor.key("Tab");
    expect(Bun.stripANSI(editor.render(68, 80))).toMatch(
      /Interrupt and send +\(no keys\)/,
    );
  },
);

test("a dispatcher from the environment identifies the monitor at once", () => {
  for (const [env, dispatcher] of [
    [{ TAUBE_DISPATCHER: "lead" }, "lead"],
    [{ CLAUDE_CODE_SESSION_ID: "c" }, "claude:c"],
    [{ CODEX_THREAD_ID: "t" }, "codex:t"],
  ] as const)
    expect(createInterruptActor(env, () => {})()).toEqual({ dispatcher });
});

test("a monitor without any caller ID asks nothing and is unidentified", () => {
  for (const env of [{}, { TAUBE_DISPATCHER: " ", GROK_SESSION_ID: " " }])
    expect(
      createInterruptActor({ PATH: process.env.PATH, ...env }, () => {})(),
    ).toBeUndefined();
});

test("with only a caller ID the monitor waits for Taube's answer", async () => {
  for (const [caller, expected] of [
    [{ GROK_SESSION_ID: "g" }, { dispatcher: null }],
    [
      {
        GROK_SESSION_ID: "g",
        TAUBE_INHERITED_CALLER_SIGNALS: '{"grok":"g"}',
      },
      undefined,
    ],
  ] as const) {
    const answered = Promise.withResolvers<void>();
    const actor = createInterruptActor(
      { PATH: process.env.PATH, ...caller },
      answered.resolve,
    );
    expect(actor()).toBe("checking");
    expect(interruptAvailability(running, actor())).toEqual({
      reason: "Interrupt unavailable · still asking Taube who you are",
    });
    await answered.promise;
    expect(actor()).toEqual(expected);
  }
});

test("interrupt is available only for a running run and an identified actor", () => {
  for (const [session, reason] of [
    [{ ...running, status: "queued" }, "after start"],
    [{ ...running, status: "completed" }, "no turn is running"],
    [{ ...running, status: "failed" }, "no turn is running"],
    [{ ...running, status: "interrupted" }, "no turn is running"],
    [{ ...running, status: "paused" }, "unknown status"],
    [{ ...running, acpSessionId: undefined }, "no ACP ID"],
    [{ ...running, id: "--all" }, "invalid session record"],
  ] as const) {
    const result = interruptAvailability(session, owner);
    expect("reason" in result && result.reason).toContain(reason);
  }
  expect(interruptAvailability(running, undefined)).toEqual({
    reason: unidentifiedActor,
  });
  expect(unidentifiedActor).toContain("TAUBE_DISPATCHER");
  expect(interruptAvailability(running, owner)).toEqual({
    sessionId: running.id,
    owner: "lead",
    force: false,
  });
  expect(interruptAvailability(running, { dispatcher: "desk" })).toMatchObject({
    force: true,
  });
  expect(
    interruptAvailability({ ...running, dispatcher: undefined }, owner),
  ).toMatchObject({ owner: null, force: true });
});

test("the command carries the scope flags, --force and --all as needed", () => {
  const plan = { sessionId: "run", owner: "lead", force: false };
  const head = ["sessions", "send", "run", "--interrupt"];
  expect(interruptArgs({ kind: "all" }, plan)).toEqual([...head, "--all"]);
  expect(interruptArgs({ kind: "mine" }, plan)).toEqual([...head, "--mine"]);
  expect(
    interruptArgs({ kind: "dispatcher", id: "lead" }, { ...plan, force: true }),
  ).toEqual([...head, "--dispatcher", "lead", "--force"]);
  expect(
    interruptArgs({ kind: "mine" }, { ...plan, owner: null, force: true }),
  ).toEqual([...head, "--all", "--force"]);
});

test("every interrupt result is read from one JSON line", async () => {
  const line = (name: string) => readFile(fixture(name), "utf8");
  expect(parseInterrupt(await line("redirect-send.ndjson"), "", 0)).toEqual({
    status: "delivered",
    sessionId: "sample-redirect",
    messageId: "message-redirect",
  });
  expect(parseInterrupt(await line("forced-stop-send.ndjson"), "", 2)).toEqual({
    status: "forced_stop",
    sessionId: "sample-forced",
    messageId: "message-forced",
  });
  expect(
    parseInterrupt(
      '{"sessionId":"s","messageId":"m","status":"queued","interrupted":null}\n',
      "",
      0,
    ),
  ).toEqual({ status: "queued", sessionId: "s", messageId: "m" });
  const notRunning = parseInterrupt(
    await line("not-running-send.ndjson"),
    "",
    1,
  );
  expect("error" in notRunning && notRunning.error).toStartWith(
    "Not interrupted: the run is not running. Session sample-forced is interrupted.",
  );
  for (const [code, words] of [
    ["usage", "rejected the interrupt command"],
    ["not_found", "did not find the session"],
    ["not_running", "is not running"],
    ["not_owner", "another dispatcher owns the run"],
    ["interrupt_pending", "already pending"],
    ["unsupported", "does not support interrupt"],
    ["outcome_unknown", "Delivery unknown"],
    ["new_code", "Interrupt failed (new_code)"],
  ]) {
    const output = JSON.stringify({
      sessionId: null,
      status: "error",
      code,
      message: "Detail.",
    });
    const result = parseInterrupt(output, "taube: Detail.", 1);
    expect("error" in result && result.error).toContain(words);
    expect("error" in result && result.error).toEndWith("Detail.");
  }
  const old = parseInterrupt("", "taube: Unknown option '--interrupt'.", 1);
  expect("error" in old && old.error).toContain("Taube 0.7.0 or later");
  const lost = parseInterrupt("", "", 137);
  expect("error" in lost && lost.error).toContain("Delivery unknown");
});

function keyOf(name: string, extra: Partial<Key> = {}): Key {
  return { name, ctrl: false, meta: false, shift: false, ...extra };
}
const enter = keyOf("return");
const escapeKey = keyOf("escape", { meta: true });

function controller(
  session: MonitorSession,
  result: InterruptResult = {
    status: "delivered",
    sessionId: running.id,
    messageId: "m-1",
  },
) {
  const state = { session, calls: [] as [InterruptPlan, string][] };
  const redraws = Promise.withResolvers<void>();
  const reply = createSessionReply({
    selected: () => state.session,
    latest: () => state.session,
    find: () => undefined,
    actor: owner,
    interrupt: async (plan, prompt) => {
      state.calls.push([plan, prompt]);
      return result;
    },
    redraw: redraws.resolve,
  });
  const type = (text: string) => {
    for (const char of text) reply.key(char, keyOf(char));
  };
  const rows = () => reply.rows(200).map((row) => Bun.stripANSI(row));
  // Draw the dialog, then press Enter on it.
  const accept = () => {
    reply.setShown(true);
    reply.key("\r", enter);
  };
  return { reply, state, type, rows, accept, redrawn: redraws.promise };
}

test("the owner confirms once, and only a drawn dialog accepts Enter", async () => {
  const { reply, state, type, rows, accept, redrawn } = controller(running);
  reply.open("interrupt");
  expect(rows().at(-1)).toBe("interrupt and send · cancels the running turn");
  expect(reply.hints).toStartWith("Enter confirm");
  type("new plan");
  reply.key("\r", enter);
  expect(reply.confirmation?.lines.join(" ")).toContain(
    "The running turn will be cancelled.",
  );
  // A second Return typed ahead of the dialog does nothing.
  reply.key("\r", enter);
  expect(state.calls).toEqual([]);
  accept();
  await redrawn;
  expect(state.calls).toEqual([
    [{ sessionId: running.id, owner: "lead", force: false }, "new plan"],
  ]);
  expect(reply.isOpen).toBe(false);
  expect(reply.message(running)).toContain("started the next turn");
});

test("a foreign owner and a missing owner need a second confirmation", async () => {
  for (const [dispatcher, words] of [
    ["desk", "owned by desk – needs --force"],
    [undefined, "no owner recorded – needs --force"],
  ] as const) {
    const run = { ...running, dispatcher };
    const { reply, state, type, rows, accept, redrawn } = controller(run);
    reply.open("interrupt");
    expect(rows().at(-1)).toContain(words);
    type("stop that");
    reply.key("\r", enter);
    expect(reply.confirmation?.lines).toContain(words);
    accept();
    expect(reply.confirmation?.title).toBe("Interrupt with --force?");
    expect(reply.confirmation?.lines).toContain(words);
    expect(state.calls).toEqual([]);
    accept();
    await redrawn;
    expect(state.calls[0][0].force).toBe(true);
  }
});

test("Esc returns to the draft and a pasted Return never confirms", () => {
  const { reply, state, type } = controller(running);
  reply.open("interrupt");
  type("keep me");
  reply.key("\r", enter);
  reply.setShown(true);
  reply.key(undefined, keyOf("paste-start"));
  reply.key("\r", enter);
  reply.key(undefined, keyOf("paste-end"));
  expect(reply.confirmation).toBeDefined();
  reply.key(undefined, escapeKey);
  expect(reply.confirmation).toBeUndefined();
  expect(reply.draft).toBe("keep me");
  expect(state.calls).toEqual([]);
  reply.key(undefined, escapeKey);
  expect(reply.isOpen).toBe(false);
});

test("a run that ends during the confirmation cancels it and keeps the draft", () => {
  const { reply, state, type, rows, accept } = controller(running);
  reply.open("interrupt");
  type("too late");
  reply.key("\r", enter);
  state.session = { ...running, status: "completed" };
  accept();
  expect(reply.confirmation).toBeUndefined();
  expect(reply.draft).toBe("too late");
  expect(rows()).toContain("Interrupt unavailable · no turn is running");
  expect(state.calls).toEqual([]);
  // A change of owner asks again instead of sending with old facts.
  state.session = running;
  reply.key("\r", enter);
  state.session = { ...running, dispatcher: "desk" };
  reply.validate();
  expect(reply.confirmation).toBeUndefined();
  expect(rows()).toContain("The run changed. Confirm again.");
});

test("a failed or forced interrupt keeps the draft with the reason", async () => {
  for (const [result, words] of [
    [{ error: "Not sent: another interrupt is already pending." }, "pending"],
    [
      { status: "forced_stop", sessionId: running.id, messageId: "m-1" },
      "your message was discarded",
    ],
  ] as const) {
    const { reply, type, rows, accept, redrawn } = controller(running, result);
    reply.open("interrupt");
    type("again");
    reply.key("\r", enter);
    accept();
    await redrawn;
    expect(reply.isOpen).toBe(true);
    expect(reply.draft).toBe("again");
    expect(rows().join(" ")).toContain(words);
  }
});

test("a queued interrupt result shows the message as a follow-up", async () => {
  const { reply, type, accept, redrawn } = controller(running, {
    status: "queued",
    sessionId: running.id,
    messageId: "m-queued",
  });
  reply.open("interrupt");
  type("later");
  reply.key("\r", enter);
  accept();
  await redrawn;
  expect(reply.message(running)).toContain("queued as a follow-up");
  const view = reply.transcript(ready([]));
  expect(view?.messages).toMatchObject([
    { messageId: "m-queued", status: "queued", prompt: "later" },
  ]);
});

test("a disabled interrupt shows its reason and the demo sends nothing", () => {
  const unnamed = createSessionReply({
    selected: () => running,
    latest: () => running,
    find: () => undefined,
    redraw: () => {},
  });
  unnamed.open("interrupt");
  expect(unnamed.isOpen).toBe(false);
  expect(unnamed.message(running)).toBe(unidentifiedActor);

  const demo = createSessionReply({
    selected: () => running,
    latest: () => running,
    find: () => undefined,
    actor: owner,
    redraw: () => {},
  });
  demo.open("interrupt");
  demo.key("a", keyOf("a"));
  demo.key("\r", enter);
  demo.setShown(true);
  demo.key("\r", enter);
  expect(demo.rows(80).map((row) => Bun.stripANSI(row))).toContain(
    "Interrupt needs the live monitor. The demo sends nothing.",
  );
});

test("the confirmation fits narrow and wide terminals", () => {
  const content = {
    title: "Interrupt with --force?",
    lines: ["sample-run", "owned by desk – needs --force"],
    controls: "Enter Force  Esc Back",
  };
  for (const [columns, rows] of [
    [50, 20],
    [140, 36],
  ]) {
    const background = Array(rows).fill(" ".repeat(columns)).join("\n");
    const dialog = interruptConfirmation(background, columns, rows, content);
    const frame = Bun.stripANSI(dialog.frame);
    expect(dialog.ready).toBe(true);
    expect(frame).toContain("owned by desk – needs --force");
    expect(frame).toContain("Enter Force  Esc Back");
    expect(
      frame.split("\n").every((row) => Bun.stringWidth(row) === columns),
    ).toBe(true);
  }
  expect(interruptConfirmation("", 12, 3, content).ready).toBe(false);
});

test("details offer interrupt next to reply only when it can run", () => {
  const footer = (canInterrupt: boolean) => {
    const ui = createDashboard();
    ui.render([running], "Offline", 140, 36, now);
    ui.key("right");
    const frame = ui.render(
      [running],
      "Offline",
      140,
      36,
      now,
      ready([]),
      true,
      {
        canStop: () => false,
        message: () => undefined,
        canInterrupt: () => canInterrupt,
      },
    );
    return Bun.stripANSI(frame).split("\n").at(-1);
  };
  expect(footer(true)).toContain("r reply  i interrupt");
  expect(footer(false)).not.toContain("interrupt");
});

test.skipIf(process.platform === "win32")(
  "the live monitor interrupts through Taube after both confirmations",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "monitor-interrupt-live-"));
    const record = join(root, "send.json");
    const turns = {
      sessionId: running.id,
      available: true,
      turns: [turn(1, { status: "running", finishedAt: null })],
    };
    try {
      await writeFile(
        join(root, "taube"),
        `#!${process.execPath}
import { writeFileSync } from "node:fs";
const argv = process.argv.slice(2);
const hold = () => new Promise((resolve) => setTimeout(resolve, 20000));
if (argv[0] === "sessions" && argv[1] === "watch") {
  console.log(JSON.stringify({ type: "snapshot", sessions: [${JSON.stringify(running)}] }));
  await hold();
} else if (argv[0] === "sessions" && argv[1] === "turns") {
  console.log(${JSON.stringify(JSON.stringify(turns))});
  await hold();
} else if (argv[0] === "sessions" && argv[1] === "send") {
  const stdin = await Bun.stdin.text();
  writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv, stdin }));
  console.log(JSON.stringify({ sessionId: argv[2], messageId: "m-1", status: "delivered", turn: 2 }));
} else process.exitCode = 1;
`,
        { mode: 0o755 },
      );
      let output = "";
      let mark = 0;
      const decoder = new TextDecoder();
      const steps: [string, string][] = [
        ["running", "\x1b[C"],
        ["i interrupt", "i"],
        ["owned by lead – needs --force", "new plan"],
        ["new plan▏", "\r"],
        ["Interrupt running turn?", "\r"],
        ["Interrupt with --force?", "\r"],
        ["started the next turn", "q"],
      ];
      const child = Bun.spawn(
        [process.execPath, join(import.meta.dir, "../src/cli.ts")],
        {
          env: {
            ...process.env,
            HOME: root,
            LOSOFT_TAUBE_HOME: join(root, ".taube"),
            XDG_CONFIG_HOME: root,
            TAUBE_DISPATCHER: "desk",
            PATH: [root, process.env.PATH].join(delimiter),
          },
          terminal: {
            cols: 100,
            rows: 30,
            data(terminal, bytes) {
              output += Bun.stripANSI(decoder.decode(bytes, { stream: true }));
              const next = steps[0];
              if (!next || !output.slice(mark).includes(next[0])) return;
              steps.shift();
              mark = output.length;
              terminal.write(next[1]);
            },
          },
        },
      );
      const timeout = setTimeout(() => child.kill("SIGKILL"), 8000);
      try {
        expect(await child.exited, output.slice(-3000)).toBe(0);
        expect(steps).toEqual([]);
      } finally {
        clearTimeout(timeout);
        child.terminal?.close();
      }
      expect(await Bun.file(record).json()).toEqual({
        argv: [
          "sessions",
          "send",
          running.id,
          "--interrupt",
          "--all",
          "--force",
        ],
        stdin: "new plan",
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
