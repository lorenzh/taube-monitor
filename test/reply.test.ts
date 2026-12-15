import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Key } from "node:readline";
import { createDashboard } from "../src/dashboard.ts";
import { dialogScrollKeys } from "../src/keyboard-help.ts";
import { projectSession } from "../src/monitor.ts";
import {
  commands,
  presetNames,
  resolveMonitorConfig,
} from "../src/monitor-config.ts";
import { createMonitorInput } from "../src/monitor-input.ts";
import { createReplyInput, draftRows } from "../src/reply-input.ts";
import {
  createSessionReply,
  denyNotice,
  latestReplyRun,
  parseReceipt,
  type ReplyResult,
  replyArgs,
  replyAvailability,
  replyError,
  requestReply,
} from "../src/session-reply.ts";
import { createSettingsEditor } from "../src/settings-editor.ts";
import type { MonitorSession } from "../src/state/session.ts";
import type { Transcript } from "../src/turns.ts";

const now = new Date(2026, 11, 3, 17).getTime();
const startedAt = new Date(2026, 11, 3, 16, 32).toISOString();

const running: MonitorSession = {
  id: "sample-run",
  acpSessionId: "acp-sample",
  dispatcher: "desk",
  target: "codex",
  status: "running",
  startedAt,
};

function view(sessionId = running.id, extra = {}): Transcript {
  return {
    kind: "ready",
    sessionId,
    turns: [
      {
        number: 1,
        startedAt,
        finishedAt: null,
        status: "running",
        stopReason: null,
        prompt: "Review the parser.",
        response: "",
      },
    ],
    ...extra,
  };
}

function keyOf(name: string, extra: Partial<Key> = {}): Key {
  return { name, ctrl: false, meta: false, shift: false, ...extra };
}

function typeText(
  target: { key(text: string | undefined, key: Key): unknown },
  text: string,
) {
  for (const char of text) target.key(char, keyOf(char));
}

test.each([...presetNames])(
  "%s binds reply to r in help and settings",
  (preset) => {
    const options = resolveMonitorConfig({ preset });
    expect(options.bindings.byAction.reply).toEqual(["r"]);
    expect(options.bindings.byKey.get("r")).toBe(commands.reply);
    const ui = createDashboard(options);
    ui.key("?");
    expect(Bun.stripANSI(ui.render([], "Offline", 84, 90, now))).toMatch(
      / r +Reply: Enter sends, Alt\+Enter or Ctrl\+O adds a line/,
    );
    const editor = createSettingsEditor({ preset });
    editor.key("Tab");
    editor.key("Tab");
    expect(Bun.stripANSI(editor.render(72, 80))).toMatch(/Reply +r /);
  },
);

test.each([...presetNames])(
  "%s leaves reply unbound when r already has an action and still starts",
  (preset) => {
    const draft = { preset, bindings: { quit: "r" } };
    const options = resolveMonitorConfig(draft);
    expect(options.bindings.byAction.reply).toEqual([]);
    expect(options.bindings.byKey.get("r")).toBe(commands.quit);
    const ui = createDashboard(options);
    ui.key("?");
    expect(Bun.stripANSI(ui.render([], "Offline", 84, 90, now))).toMatch(
      /Unbound +Reply: Enter sends/,
    );
    const editor = createSettingsEditor(draft);
    editor.key("Tab");
    editor.key("Tab");
    expect(Bun.stripANSI(editor.render(72, 80))).toMatch(/Reply +\(no keys\)/);
  },
);

test("an explicit reply binding replaces r", () => {
  const options = resolveMonitorConfig({ bindings: { reply: "R" } });
  expect(options.bindings.byAction.reply).toEqual(["R"]);
  expect(options.bindings.byKey.has("r")).toBe(false);
});

test("reply chooses the effect by status and disables what it cannot send", () => {
  const cases = [
    ["running", "queue follow-up"],
    ["completed", "resume (new run)"],
    ["failed", "continue (new run)"],
    ["interrupted", "continue (new run)"],
  ] as const;
  for (const [status, effect] of cases)
    expect(replyAvailability({ ...running, status })).toEqual({
      effect,
      deny: false,
    });
  expect(replyAvailability({ ...running, status: "queued" })).toEqual({
    reason: "Reply available after start",
  });
  expect(replyAvailability({ ...running, status: "paused" })).toEqual({
    reason: "Reply unavailable · unknown status",
  });
  expect(replyAvailability({ ...running, acpSessionId: undefined })).toEqual({
    reason: "Reply unavailable · no ACP ID recorded",
  });
  expect(replyAvailability({ ...running, dispatcher: undefined })).toEqual({
    reason: "Reply unavailable · no dispatcher recorded",
  });
  expect(replyAvailability({ ...running, id: "--all" })).toEqual({
    reason: "Reply unavailable · invalid session record",
  });
});

test("a terminal caller-mode run gets --permission-mode deny, a running one does not", () => {
  const caller = { ...running, permissionMode: "caller" };
  expect(replyAvailability(caller)).toEqual({
    effect: "queue follow-up",
    deny: false,
  });
  for (const status of ["completed", "failed", "interrupted"])
    expect(replyAvailability({ ...caller, status })).toMatchObject({
      deny: true,
    });
  expect(
    replyAvailability({
      ...running,
      status: "completed",
      permissionMode: "deny",
    }),
  ).toMatchObject({ deny: false });
  const base = [
    "dispatch",
    "--session",
    "sample-run",
    "--dispatcher",
    "desk",
    "--detach",
    "--output",
    "json",
  ];
  expect(replyArgs(running, false)).toEqual(base);
  expect(replyArgs(running, true)).toEqual([
    ...base,
    "--permission-mode",
    "deny",
  ]);
  // No positional target and no watch scope flags.
  expect(replyArgs(running, false)).not.toContain("--all");
  expect(replyArgs(running, false)).not.toContain("codex");
});

test("the input sends on Enter, adds lines on Alt+Enter and Ctrl+O, and closes on Esc", () => {
  const input = createReplyInput();
  const actions: unknown[] = [];
  const terminal = createMonitorInput(
    (text, key) => actions.push(input.key(text, key)),
    () => {},
  );
  terminal.write("ab\x1b\rc\x0fd");
  expect(input.text).toBe("ab\nc\nd");
  terminal.write("\x7f");
  expect(input.text).toBe("ab\nc\n");
  expect(actions.filter(Boolean)).toEqual([]);
  terminal.write("é\r");
  expect(input.text).toBe("ab\nc\né");
  expect(actions.filter(Boolean)).toEqual(["send"]);
  terminal.close();
  expect(input.key(undefined, keyOf("escape", { meta: true }))).toBe("close");
  // Navigation and other control keys do not edit the draft.
  for (const name of ["up", "down", "left", "right", "pageup", "tab", "f3"])
    expect(input.key(undefined, keyOf(name))).toBeUndefined();
  expect(input.key("\x03", keyOf("c", { ctrl: true }))).toBeUndefined();
  expect(input.text).toBe("ab\nc\né");
});

test("a Return inside a bracketed paste adds a line and never sends", () => {
  const input = createReplyInput();
  const actions: unknown[] = [];
  const terminal = createMonitorInput(
    (text, key) => actions.push(input.key(text, key)),
    () => {},
  );
  terminal.write("\x1b[200~first\r\nsecond\rthird\n\tend\r\x1b[201~");
  expect(input.text).toBe("first\nsecond\nthird\n\tend\n");
  expect(actions.filter(Boolean)).toEqual([]);
  // A paste split across reads keeps the paste mode.
  terminal.write("\x1b[200~x\r");
  terminal.write("y\x1b[201~\r");
  expect(input.text).toBe("first\nsecond\nthird\n\tend\nx\ny");
  expect(actions.filter(Boolean)).toEqual(["send"]);
  terminal.close();
});

test("draft rows wrap, show a cursor and keep the last rows", () => {
  expect(draftRows("", 20, 6)).toEqual(["› ▏"]);
  expect(draftRows("one\ntwo", 20, 6)).toEqual(["› one", "  two▏"]);
  const long = draftRows("a\nb\nc\nd", 20, 2);
  expect(long).toEqual(["  c", "  d▏"]);
  for (const row of draftRows("word ".repeat(20), 12, 10))
    expect(Bun.stringWidth(row)).toBeLessThanOrEqual(12);
  expect(draftRows("bad\x1b[31mred\ttab", 30, 2)[0]).not.toContain("\x1b");
});

test("receipts and failures are read from Taube output", () => {
  expect(
    parseReceipt('{"sessionId":"run-2","status":"queued","messageId":"m-1"}'),
  ).toEqual({ status: "queued", sessionId: "run-2", messageId: "m-1" });
  expect(parseReceipt('{"sessionId":"run-2","status":"queued"}')).toEqual({
    status: "queued",
    sessionId: "run-2",
  });
  expect(
    parseReceipt('{"sessionId":"run-3","status":"registered","target":"x"}'),
  ).toEqual({ status: "registered", sessionId: "run-3" });
  for (const bad of [
    "",
    "nope",
    '{"status":"queued"}',
    '{"sessionId":"","status":"queued"}',
    '{"sessionId":"x","status":"failed"}',
  ])
    expect(parseReceipt(bad)).toBeUndefined();
  const preflight = JSON.stringify({
    sessionId: null,
    status: "failed",
    exitCode: 1,
    error: "Session sample-run\nended.",
    text: "",
  });
  expect(replyError(preflight, "ignored", 1)).toBe("Session sample-run ended.");
  expect(replyError("", "Unknown option '--detach'\n", 1)).toBe(
    "Unknown option '--detach'",
  );
  expect(replyError("", "", 2)).toBe(
    "Taube could not send the reply (exit 2).",
  );
});

test.skipIf(process.platform === "win32")(
  "the reply spawns Taube with the prompt on stdin and reads each receipt",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "taube-reply-"));
    const executable = join(root, "taube");
    const record = join(root, "call.json");
    const env = {
      ...process.env,
      PATH: `${root}:${process.env.PATH}`,
      LOSOFT_TAUBE_HOME: join(root, "synthetic home"),
      TEST_REPLY_RECORD: record,
      TEST_REPLY_CASE: "queued",
    };
    try {
      await writeFile(
        executable,
        `#!${process.execPath}
const argv = process.argv.slice(2);
const stdin = await Bun.stdin.text();
await Bun.write(process.env.TEST_REPLY_RECORD, JSON.stringify({ argv, stdin }));
const id = argv[2];
switch (process.env.TEST_REPLY_CASE) {
  case "queued":
    console.log(JSON.stringify({ sessionId: id, status: "queued", messageId: "m-1" }));
    break;
  case "old-runner":
    console.log(JSON.stringify({ sessionId: id, status: "queued" }));
    break;
  case "registered":
    console.log(JSON.stringify({ sessionId: "run-new", status: "registered" }));
    break;
  case "preflight":
    console.log(JSON.stringify({ sessionId: null, status: "failed", exitCode: 1, error: "Session ended meanwhile.", text: "" }));
    process.exitCode = 1;
    break;
  case "stderr":
    console.error("synthetic diagnostic");
    process.exitCode = 1;
    break;
  default:
    console.log("not json");
}
`,
      );
      await chmod(executable, 0o700);
      const prompt = "First line\nsecond line ✓";
      expect(await requestReply(running, prompt, false, env)).toEqual({
        status: "queued",
        sessionId: running.id,
        messageId: "m-1",
      });
      expect(await Bun.file(record).json()).toEqual({
        argv: replyArgs(running, false),
        stdin: prompt,
      });
      const done = {
        ...running,
        status: "completed",
        permissionMode: "caller",
      };
      expect(
        await requestReply(done, "x", true, {
          ...env,
          TEST_REPLY_CASE: "registered",
        }),
      ).toEqual({ status: "registered", sessionId: "run-new" });
      expect((await Bun.file(record).json()).argv).toEqual(
        replyArgs(done, true),
      );
      const outcomes: [string, ReplyResult][] = [
        ["old-runner", { status: "queued", sessionId: running.id }],
        ["preflight", { error: "Session ended meanwhile." }],
        ["stderr", { error: "synthetic diagnostic" }],
        ["invalid", { error: "Taube returned an invalid reply receipt." }],
      ];
      for (const [mode, result] of outcomes)
        expect(
          await requestReply(running, "x", false, {
            ...env,
            TEST_REPLY_CASE: mode,
          }),
        ).toEqual(result);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

function controller(
  selected: MonitorSession | undefined,
  result: ReplyResult | Promise<ReplyResult> = {
    status: "queued",
    sessionId: running.id,
    messageId: "m-1",
  },
  latest = () => selected,
) {
  const calls: [string, string, boolean][] = [];
  const redraws = Promise.withResolvers<void>();
  const reply = createSessionReply({
    selected: () => selected,
    latest,
    find: (id) => (id === selected?.id ? selected : undefined),
    request: async (session, prompt, deny) => {
      calls.push([session.id, prompt, deny]);
      return result;
    },
    redraw: redraws.resolve,
  });
  return { reply, calls, redrawn: redraws.promise };
}

test("reply shows the disabled reason instead of opening", () => {
  const queued = { ...running, status: "queued" };
  const { reply } = controller(queued);
  reply.open();
  expect(reply.isOpen).toBe(false);
  expect(reply.message(queued)).toBe("Reply available after start");
  reply.dismiss();
  expect(reply.message(queued)).toBeUndefined();
  const { reply: none } = controller({ ...running, dispatcher: undefined });
  none.open();
  expect(none.isOpen).toBe(false);
  expect(none.message({ ...running })).toBe(
    "Reply unavailable · no dispatcher recorded",
  );
});

test("Esc closes the input without sending", () => {
  const { reply, calls } = controller(running);
  reply.open();
  typeText(reply, "draft");
  reply.key(undefined, keyOf("escape", { meta: true }));
  expect(reply.isOpen).toBe(false);
  expect(calls).toEqual([]);
});

test("the input footer names the effect and the caller-mode denial", () => {
  for (const [session, footer] of [
    [running, "queue follow-up"],
    [{ ...running, status: "completed" }, "resume (new run)"],
    [{ ...running, status: "failed" }, "continue (new run)"],
    [{ ...running, status: "interrupted" }, "continue (new run)"],
    [
      { ...running, status: "completed", permissionMode: "caller" },
      `resume (new run) · ${denyNotice}`,
    ],
    [{ ...running, permissionMode: "caller" }, "queue follow-up"],
  ] as const) {
    const { reply } = controller(session);
    reply.open();
    const rows = reply.rows(200).map((row) => Bun.stripANSI(row));
    expect(rows).toEqual(["› ▏", footer]);
  }
});

test("the input footer follows a status change while the input is open", () => {
  let shown: MonitorSession = { ...running, permissionMode: "caller" };
  const reply = createSessionReply({
    selected: () => shown,
    latest: () => shown,
    find: () => undefined,
    redraw: () => {},
  });
  reply.open();
  const footer = () => Bun.stripANSI(reply.rows(200).at(-1) ?? "");
  expect(footer()).toBe("queue follow-up");
  shown = { ...shown, status: "failed" };
  expect(footer()).toBe(`continue (new run) · ${denyNotice}`);
  shown = { ...shown, status: "queued" };
  expect(footer()).toBe("Reply available after start");
});

test("submit rechecks the latest run and keeps the draft when it cannot send", async () => {
  let latest: MonitorSession | undefined = running;
  const { reply, calls } = controller(running, undefined, () => latest);
  reply.open();
  reply.key("\r", keyOf("return"));
  expect(reply.rows(80).map((row) => Bun.stripANSI(row))).toContain(
    "Type a reply first.",
  );
  typeText(reply, "Add a test");
  latest = { ...running, status: "queued" };
  reply.key("\r", keyOf("return"));
  expect(reply.isOpen).toBe(true);
  expect(reply.draft).toBe("Add a test");
  expect(reply.rows(80).map((row) => Bun.stripANSI(row))).toContain(
    "Reply available after start",
  );
  expect(calls).toEqual([]);
  // A caller-mode run that ended since selection now denies permission requests.
  latest = { ...running, status: "completed", permissionMode: "caller" };
  reply.key("\r", keyOf("return"));
  expect(calls).toEqual([[running.id, "Add a test", true]]);
});

test("a Taube error shows in the input and keeps the draft", async () => {
  const { reply, calls, redrawn } = controller(running, {
    error: "Session sample-run ended meanwhile.",
  });
  reply.open();
  typeText(reply, "Line one");
  reply.key("\x0f", keyOf("o", { ctrl: true }));
  typeText(reply, "two");
  reply.key("\r", keyOf("return"));
  expect(reply.rows(80).map((row) => Bun.stripANSI(row))).toContain(
    "Sending reply…",
  );
  // Keys wait while the reply is in flight.
  typeText(reply, "zz");
  await redrawn;
  expect(calls).toEqual([[running.id, "Line one\ntwo", false]]);
  expect(reply.isOpen).toBe(true);
  expect(reply.draft).toBe("Line one\ntwo");
  const rows = reply.rows(80).map((row) => Bun.stripANSI(row));
  expect(rows).toEqual([
    "› Line one",
    "  two▏",
    "Session sample-run ended meanwhile.",
    "queue follow-up",
  ]);
});

test("only a draft edit clears the error; F2, F3 and navigation keep it", async () => {
  const { reply, redrawn } = controller(running, {
    error: "Synthetic refusal",
  });
  reply.open();
  typeText(reply, "Check sample");
  reply.key("\r", keyOf("return"));
  await redrawn;
  const rows = () => reply.rows(80).map((row) => Bun.stripANSI(row));
  expect(rows()).toContain("Synthetic refusal");
  const inert: [string | undefined, Key][] = [
    [undefined, keyOf("f2")],
    [undefined, keyOf("f3")],
    [undefined, keyOf("down")],
    [undefined, keyOf("up")],
    [undefined, keyOf("pagedown")],
    ["\t", keyOf("tab")],
  ];
  for (const [text, key] of inert) {
    reply.key(text, key);
    expect(rows()).toContain("Synthetic refusal");
    expect(reply.draft).toBe("Check sample");
  }
  typeText(reply, "x");
  expect(reply.draft).toBe("Check samplex");
  expect(rows()).not.toContain("Synthetic refusal");
});

test("a queued receipt shows the reply at once and reconciles it by message ID", async () => {
  const { reply, redrawn } = controller(running);
  reply.open();
  typeText(reply, "Also check the docs");
  reply.key("\r", keyOf("return"));
  await redrawn;
  expect(reply.isOpen).toBe(false);
  expect(reply.message(running)).toBe(
    "Reply queued · Taube delivers it after the current turn",
  );
  const before = view();
  const shown = reply.transcript(before);
  expect(shown).not.toBe(before);
  expect(reply.transcript(before)).toBe(shown);
  expect(shown).toMatchObject({
    messages: [
      { messageId: "m-1", prompt: "Also check the docs", status: "queued" },
    ],
  });
  const ui = createDashboard();
  const draw = (transcript: Transcript | undefined) =>
    Bun.stripANSI(ui.render([running], "Offline", 90, 40, now, transcript));
  draw(shown);
  ui.key("enter");
  expect(draw(shown)).toMatch(/┃ › Also check the docs[^\n]*\n│ ┃ {3}queued/);
  // Taube reports the same message: its own status replaces the local one.
  const delivered = view(running.id, {
    messages: [
      {
        messageId: "m-1",
        prompt: "Also check the docs",
        status: "delivered",
        turnNumber: 2,
      },
    ],
  });
  expect(reply.transcript(delivered)).toBe(delivered);
  expect(reply.transcript(before)).toBe(before);
});

test("an accepted reply stays visible while turns load or are unavailable", async () => {
  const { reply, redrawn } = controller(running);
  reply.open();
  typeText(reply, "Also check the docs");
  reply.key("\r", keyOf("return"));
  await redrawn;
  const ui = createDashboard();
  const draw = (transcript: Transcript | undefined) =>
    Bun.stripANSI(ui.render([running], "Offline", 90, 40, now, transcript));
  draw(undefined);
  ui.key("enter");
  const loading: Transcript = { sessionId: running.id, kind: "loading" };
  const unavailable: Transcript = {
    sessionId: running.id,
    kind: "unavailable",
  };
  for (const [current, status] of [
    [loading, "Loading turns…"],
    [unavailable, "Turn history unavailable"],
    [view(), "Review the parser."],
  ] as const) {
    const shown = reply.transcript(current);
    expect(shown).not.toBe(current);
    const frame = draw(shown);
    expect(frame).toContain(status);
    expect(frame).toMatch(/┃ › Also check the docs[^\n]*\n│ ┃ {3}queued/);
  }
  // Once the turns arrive with the same message ID, Taube's status wins.
  const delivered = view(running.id, {
    messages: [
      {
        messageId: "m-1",
        prompt: "Also check the docs",
        status: "delivered",
        turnNumber: 2,
      },
    ],
  });
  expect(reply.transcript(delivered)).toBe(delivered);
  expect(reply.transcript(loading)).toBe(loading);
});

test("a queued receipt without a message ID is accepted without matching text", async () => {
  const { reply, redrawn } = controller(running, {
    status: "queued",
    sessionId: running.id,
  });
  reply.open();
  typeText(reply, "Review the parser.");
  reply.key("\r", keyOf("return"));
  await redrawn;
  expect(reply.isOpen).toBe(false);
  expect(reply.message(running)).toBe(
    "Reply accepted · the timeline shows its delivery",
  );
  const current = view();
  expect(reply.transcript(current)).toBe(current);
});

test("a registered receipt follows the new run whatever the initial status was", async () => {
  // The record showed a running run, but Taube started a new run.
  const { reply, redrawn } = controller(running, {
    status: "registered",
    sessionId: "run-new",
  });
  reply.open();
  typeText(reply, "Continue");
  reply.key("\r", keyOf("return"));
  await redrawn;
  expect(reply.message(running)).toBe(
    "Reply sent · new run run-new registered",
  );
  const shown = reply.transcript(view());
  expect(shown).toMatchObject({
    messages: [{ prompt: "Continue", status: "queued" }],
  });
  // The new run's first turn settles the local message.
  const next = view(running.id, {
    runs: [{ id: running.id, status: "completed" }],
    turns: [
      {
        runId: "run-new",
        number: 2,
        startedAt,
        finishedAt: null,
        status: "running",
        stopReason: null,
        prompt: "Continue",
        response: "",
      },
    ],
  });
  expect(reply.transcript(next)).toBe(next);
});

test("the demo keeps the draft and sends nothing", () => {
  const reply = createSessionReply({
    selected: () => running,
    latest: () => running,
    find: () => undefined,
    redraw: () => {},
  });
  reply.open();
  typeText(reply, "hello");
  reply.key("\r", keyOf("return"));
  expect(reply.isOpen).toBe(true);
  expect(reply.draft).toBe("hello");
  expect(reply.rows(80).map((row) => Bun.stripANSI(row))).toContain(
    "Replies need the live monitor. The demo sends nothing.",
  );
});

test("the latest run of a conversation decides the recheck", () => {
  const first = { ...running, status: "completed" };
  const second = {
    ...running,
    id: "sample-run-2",
    resumedFromSessionId: first.id,
  };
  expect(latestReplyRun(first, [first, second])?.id).toBe(second.id);
  expect(latestReplyRun(first, [first])?.id).toBe(first.id);
  expect(latestReplyRun(undefined, [first])).toBeUndefined();
});

test("the open input replaces the facts footer and the key hints", () => {
  const ui = createDashboard();
  const longView = view(running.id, {
    turns: Array.from({ length: 12 }, (_, index) => ({
      number: index + 1,
      startedAt,
      finishedAt: startedAt,
      status: "completed",
      stopReason: null,
      prompt: `Prompt ${index + 1}`,
      response: `Answer ${index + 1}`,
    })),
  });
  const { reply } = controller(running);
  const draw = (width: number, open: boolean) =>
    Bun.stripANSI(
      ui.render(
        [running],
        "Offline",
        width,
        24,
        now,
        longView,
        true,
        undefined,
        new Map(),
        open ? reply : undefined,
      ),
    );
  draw(90, false);
  ui.key("enter");
  const closed = draw(90, false);
  expect(closed).toMatch(/codex │ — │ — │ running/);
  expect(closed.split("\n").at(-1)).toContain("r reply");
  reply.open();
  typeText(reply, "Ship it");
  for (const width of [40, 90]) {
    const frame = draw(width, true);
    const lines = frame.split("\n");
    expect(frame).not.toMatch(/codex │ — │ — │ running/);
    expect(lines.at(-5)).toMatch(/^├─+┤$/);
    expect(lines.at(-4)).toContain("› Ship it▏");
    expect(lines.at(-3)).toContain("queue follow-up");
    expect(lines.at(-2)).toMatch(/^╰─+╯$/);
    expect(lines.at(-1)).toMatch(/^Enter send {2}Alt\+Enter/);
    expect(frame).toContain("queue follow-up");
    // A reader at the end stays there when the input opens.
    expect(frame).not.toContain("latest");
    expect(frame).toContain("Answer 12");
    expect(lines.every((line) => Bun.stringWidth(line) === width)).toBe(true);
  }
  const queued = { ...running, status: "queued" };
  ui.key("escape");
  draw(90, false);
  const other = Bun.stripANSI(
    ui.render([queued], "Offline", 90, 24, now, view()),
  );
  expect(other.split("\n").at(-1)).not.toContain("r reply");
});

test("the view stays at the end when the run ends and the input footer grows", () => {
  const ui = createDashboard();
  let shown: MonitorSession = { ...running, permissionMode: "caller" };
  const reply = createSessionReply({
    selected: () => shown,
    latest: () => shown,
    find: () => undefined,
    redraw: () => {},
  });
  const turns = Array.from({ length: 12 }, (_, index) => ({
    number: index + 1,
    startedAt,
    finishedAt: index < 11 ? startedAt : null,
    status: index < 11 ? "completed" : "running",
    stopReason: null,
    prompt: `Prompt ${index + 1}`,
    response: `Answer ${index + 1}`,
  }));
  const draw = (transcript: Transcript) =>
    Bun.stripANSI(
      ui.render(
        [shown],
        "Offline",
        44,
        24,
        now,
        transcript,
        true,
        undefined,
        new Map(),
        reply.isOpen ? reply : undefined,
      ),
    );
  // The monitor passes the same transcript object until Taube sends more.
  const live = view(running.id, { turns });
  draw(live);
  ui.key("enter");
  reply.open();
  expect(draw(live)).not.toContain("latest");
  shown = { ...shown, status: "completed", finishedAt: startedAt };
  // The record reaches the screen one frame before its transcript.
  expect(draw(live)).not.toContain("latest");
  const ended = turns.map((turn) => ({
    ...turn,
    status: "completed",
    finishedAt: startedAt,
  }));
  const frame = draw(view(running.id, { turns: ended }));
  expect(frame).toContain("denied unless");
  expect(frame).not.toContain("latest");
  expect(frame).toContain("Answer 12");
});

test("the list marks a pending permission request and the record projects it", () => {
  const pending = projectSession(
    { id: running.id, target: "codex", status: "running" },
    {
      ...running,
      permissionMode: "caller",
      permissionPending: true,
    },
  );
  expect(pending.permissionMode).toBe("caller");
  expect(pending.permissionPending).toBe(true);
  const settled = projectSession(
    { id: running.id, target: "codex", status: "running" },
    { ...running, permissionPending: false },
  );
  expect(settled.permissionPending).toBeUndefined();
  expect(settled.permissionMode).toBeUndefined();

  const other = { ...running, id: "sample-other", acpSessionId: "acp-other" };
  const ui = createDashboard();
  const frame = Bun.stripANSI(
    ui.render([pending, other], "Offline", 120, 20, now),
  );
  const rows = frame.split("\n");
  expect(rows.find((row) => row.includes("acp-sample"))).toContain("⚑");
  expect(rows.find((row) => row.includes("acp-other"))).not.toContain("⚑");
  const narrow = Bun.stripANSI(ui.render([pending], "Offline", 50, 20, now));
  expect(narrow).toContain("⚑RUN");

  const membership = { id: "review", label: "a", index: 1, size: 2 };
  const members = [
    { ...pending, group: membership },
    {
      ...other,
      group: { ...membership, label: "b", index: 2 },
    },
  ];
  const grouped = Bun.stripANSI(
    createDashboard().render(members, "Offline", 120, 20, now),
  );
  expect(grouped.split("\n").find((row) => row.includes("review"))).toContain(
    "⚑",
  );
});

test("the permission dialog shows the recorded description read-only", () => {
  const description = `Run ${"bun test ".repeat(12)}in /work/catalog`;
  const permissionView = view(running.id, {
    turns: [
      {
        number: 1,
        startedAt,
        finishedAt: null,
        status: "running",
        stopReason: null,
        prompt: "Check it.",
        response: "",
        events: [
          {
            type: "permission",
            at: startedAt,
            requestId: "perm-1",
            description,
            outcome: "pending",
            expiresAt: new Date(2026, 11, 3, 16, 33).toISOString(),
          },
        ],
      },
    ],
  });
  const ui = createDashboard({ dateTimeFormat: "de-DE" });
  const draw = (width = 90, height = 40) =>
    Bun.stripANSI(
      ui.render([running], "Offline", width, height, now, permissionView),
    );
  draw();
  ui.key("enter");
  expect(draw()).toMatch(/› 16:32:00 +│\n│ ⚑ Permission · Run bun test/);
  ui.key("enter");
  const dialog = draw();
  expect(ui.isHelping()).toBe(true);
  expect(dialog).toContain("Permission request");
  const lines = dialog.split("\n");
  const top = lines.findIndex((line) => line.includes("╭─ Permission request"));
  const left = lines[top].indexOf("╭─ Permission request");
  const right = lines[top].indexOf("╮", left);
  const bottom = lines.findIndex((line, i) => i > top && line[left] === "╰");
  const text = lines
    .slice(top + 1, bottom)
    .map((line) => line.slice(left + 2, right - 1).trim())
    .join(" ")
    .replace(/\s+/g, " ");
  expect(text).toContain(description);
  expect(text).toContain("Status pending · expires");
  expect(text).toContain("Request perm-1");
  expect(text).toContain("The monitor does not answer permission requests.");
  expect(dialog).not.toMatch(/Allow|Reject|Cancel/);
  // Keys that would act on the session do nothing while the dialog is open.
  ui.key("down");
  ui.key("left");
  expect(ui.isHelping()).toBe(false);
  expect(ui.inspectedSessionId()).toBe(running.id);
  ui.key("enter");
  ui.key("escape");
  expect(ui.isHelping()).toBe(false);
  ui.key("enter");
  for (const [width, height] of [
    [20, 6],
    [40, 12],
  ]) {
    const small = draw(width, height).split("\n");
    expect(small).toHaveLength(height);
    expect(small.every((line) => Bun.stringWidth(line) === width)).toBe(true);
  }
});

test("a stale record keeps the draft and refuses to send, a current one sends", async () => {
  let stale: string | undefined;
  const calls: [string, boolean][] = [];
  const done = Promise.withResolvers<void>();
  // The last known record says running, so it would omit the deny flag.
  const shown = { ...running, permissionMode: "caller" };
  const reply = createSessionReply({
    selected: () => shown,
    latest: () => shown,
    find: () => undefined,
    request: async (session, _prompt, deny) => {
      calls.push([session.id, deny]);
      return { status: "queued", sessionId: session.id, messageId: "m-1" };
    },
    stale: () => stale,
    redraw: done.resolve,
  });
  reply.open();
  typeText(reply, "hello");
  stale = "Reply unavailable · watch ended";
  reply.key("\r", keyOf("return"));
  expect(calls).toEqual([]);
  expect(reply.isOpen).toBe(true);
  expect(reply.draft).toBe("hello");
  expect(reply.rows(80).map((row) => Bun.stripANSI(row))).toContain(
    "Reply unavailable · watch ended",
  );
  // With a current watch, the same draft goes out.
  stale = undefined;
  reply.key("\r", keyOf("return"));
  await done.promise;
  expect(calls).toEqual([[running.id, false]]);
  expect(reply.isOpen).toBe(false);
});

test.skipIf(process.platform === "win32")(
  "after the watch ends, reply and interrupt shortcuts leave the editor closed",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "monitor-reply-ended-"));
    const session = { ...running, permissionMode: "caller" };
    const record = join(root, "reply.json");
    try {
      await writeFile(
        join(root, "taube"),
        `#!${process.execPath}
import { writeFileSync } from "node:fs";
const argv = process.argv.slice(2);
if (argv[0] === "sessions" && argv[1] === "watch") {
  // The watch ends after its snapshot; the record may go stale.
  console.log(JSON.stringify({ type: "snapshot", sessions: [${JSON.stringify(session)}] }));
} else if (argv[0] === "sessions" && argv[1] === "turns") {
  console.log(JSON.stringify({ sessionId: argv[2], available: true, turns: [] }));
} else if (argv[0] === "dispatch") {
  writeFileSync(${JSON.stringify(record)}, JSON.stringify(argv));
  console.log(JSON.stringify({ sessionId: "run-new", status: "registered" }));
} else process.exitCode = 1;
`,
        { mode: 0o755 },
      );
      let output = "";
      let mark = 0;
      const decoder = new TextDecoder();
      const steps: [string, string][] = [
        ["Taube watch ended", "\x1b[C"],
        ["Inspected source stale", "r"],
        ["the Taube watch ended, so the run status", "i"],
        ["the Taube watch ended, so the run status", "q"],
      ];
      const child = Bun.spawn(
        [process.execPath, join(import.meta.dir, "../src/cli.ts")],
        {
          env: {
            ...process.env,
            HOME: root,
            LOSOFT_TAUBE_HOME: join(root, ".taube"),
            XDG_CONFIG_HOME: root,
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
      const timeout = setTimeout(() => child.kill("SIGKILL"), 4000);
      try {
        expect(await child.exited, output.slice(-3000)).toBe(1);
        expect(steps).toEqual([]);
        expect(output).not.toContain("queue follow-up");
      } finally {
        clearTimeout(timeout);
        child.terminal?.close();
      }
      expect(await Bun.file(record).exists()).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

// The rows inside the permission dialog, between its title and its controls.
function permissionWindow(frame: string) {
  const lines = frame.split("\n");
  const top = lines.findIndex((line) => line.includes("╭─ Permission request"));
  const left = lines[top].indexOf("╭─ Permission request");
  const right = lines[top].indexOf("╮", left);
  const bottom = lines.findIndex((line, i) => i > top && line[left] === "╰");
  const inside = lines
    .slice(top + 1, bottom)
    .map((line) => line.slice(left + 2, right - 1).trimEnd());
  return { body: inside.slice(0, -1), controls: inside.at(-1) ?? "" };
}

test("a long permission description scrolls in full at 50x20", () => {
  const words = Array.from({ length: 110 }, (_, i) => `step${i + 1}`);
  const description = `Run ${words.join(" ")} END-OF-DESCRIPTION`;
  const permissionView = view(running.id, {
    turns: [
      {
        number: 1,
        startedAt,
        finishedAt: null,
        status: "running",
        stopReason: null,
        prompt: "Check it.",
        response: "",
        events: [
          {
            type: "permission",
            at: startedAt,
            requestId: "perm-long",
            description,
            outcome: "pending",
            expiresAt: null,
          },
        ],
      },
    ],
  });
  const ui = createDashboard({ dateTimeFormat: "de-DE" });
  const draw = () =>
    Bun.stripANSI(ui.render([running], "Offline", 50, 20, now, permissionView));
  draw();
  ui.key("enter");
  draw();
  ui.key("enter");
  const first = permissionWindow(draw());
  expect(first.body.join(" ")).not.toContain("END-OF-DESCRIPTION");
  expect(first.controls).toContain("↑/↓ scroll");
  // Step down one row at a time and rebuild everything the dialog shows.
  const seen = [...first.body];
  for (let step = 0; step < 60; step++) {
    ui.key("down");
    const next = permissionWindow(draw());
    expect(ui.isHelping()).toBe(true);
    seen.push(next.body.at(-1) ?? "");
  }
  const text = [...new Set(seen)].join(" ").replace(/\s+/g, " ");
  expect(text).toContain(description);
  expect(text).toContain("The monitor does not answer permission requests.");
  // Home, End, pages and the wheel move the same view.
  ui.key("home");
  expect(permissionWindow(draw()).body).toEqual(first.body);
  ui.key("end");
  const end = permissionWindow(draw());
  expect(end.body.join(" ")).toContain("decides.");
  ui.key("pageup");
  expect(permissionWindow(draw()).body).not.toEqual(end.body);
  ui.key("pagedown");
  expect(permissionWindow(draw()).body).toEqual(end.body);
  ui.mouse({ kind: "wheelUp", x: 10, y: 10 });
  ui.mouse({ kind: "wheelDown", x: 10, y: 10 });
  expect(permissionWindow(draw()).body).toEqual(end.body);
  ui.key("escape");
  expect(ui.isHelping()).toBe(false);
});

test("the permission dialog names the active scroll keys", () => {
  const words = Array.from({ length: 110 }, (_, i) => `step${i + 1}`);
  const permissionView = view(running.id, {
    turns: [
      {
        number: 1,
        startedAt,
        finishedAt: null,
        status: "running",
        stopReason: null,
        prompt: "Check it.",
        response: "",
        events: [
          {
            type: "permission",
            at: startedAt,
            requestId: "perm-keys",
            description: `Run ${words.join(" ")}`,
            outcome: "pending",
            expiresAt: null,
          },
        ],
      },
    ],
  });
  const vim = resolveMonitorConfig({
    mouseEnabled: false,
    bindings: {
      moveUp: "k",
      moveDown: "j",
      pageUp: "Ctrl+u",
      pageDown: "Ctrl+d",
    },
  });
  for (const [options, step, page, absent] of [
    [resolveMonitorConfig({}), "↓", "PgDn", "k/j"],
    [vim, "j", "Ctrl+d", "↑/↓"],
  ] as const) {
    const ui = createDashboard({ ...options, dateTimeFormat: "de-DE" });
    const draw = () =>
      Bun.stripANSI(
        ui.render([running], "Offline", 50, 20, now, permissionView),
      );
    // Press a key as the monitor maps it through the active bindings.
    const press = (label: string) => {
      const key = { "↓": "Down", PgDn: "PageDown" }[label] ?? label;
      ui.key(options.bindings.byKey.get(key) ?? "");
    };
    draw();
    ui.key("enter");
    draw();
    ui.key("enter");
    const { controls } = permissionWindow(draw());
    expect(controls).toContain(dialogScrollKeys(options.bindings)[0]);
    expect(controls).toContain(`/${step} scroll`);
    expect(controls).not.toContain(absent);
    expect(controls).toContain("13/26");
    // Wide enough, the page keys show too.
    expect(
      permissionWindow(
        Bun.stripANSI(
          ui.render([running], "Offline", 90, 20, now, permissionView),
        ),
      ).controls,
    ).toContain(`/${page} page`);
    // Every advertised key moves the dialog.
    press(step);
    expect(permissionWindow(draw()).controls).toContain("14/26");
    press(page);
    expect(permissionWindow(draw()).controls).toContain("26/26");
  }
  expect(dialogScrollKeys(vim.bindings)).toEqual([
    "k/j scroll",
    "Ctrl+u/Ctrl+d page",
  ]);
  expect(dialogScrollKeys()).toEqual(["↑/↓ scroll", "PgUp/PgDn page"]);
  // An unbound action is left out; a pair without keys disappears.
  const partial = {
    ...vim.bindings,
    byAction: {
      ...vim.bindings.byAction,
      moveUp: [],
      pageUp: [],
      pageDown: [],
    },
  };
  expect(dialogScrollKeys(partial)).toEqual(["j scroll"]);
});

test.skipIf(process.platform === "win32")(
  "the live monitor replies through a fake Taube and only reads permissions",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "monitor-reply-"));
    const session = {
      ...running,
      permissionMode: "caller",
      permissionPending: true,
    };
    const turns = {
      sessionId: running.id,
      available: true,
      turns: [
        {
          number: 1,
          startedAt,
          finishedAt: null,
          status: "running",
          stopReason: null,
          prompt: "Check the parser.",
          response: "",
          events: [
            {
              type: "permission",
              at: startedAt,
              requestId: "perm-1",
              description: "Run bun test in /work/catalog",
              outcome: "pending",
              expiresAt: null,
            },
          ],
        },
      ],
    };
    const log = join(root, "calls.ndjson");
    const record = join(root, "reply.json");
    try {
      await writeFile(
        join(root, "taube"),
        `#!${process.execPath}
import { appendFileSync, writeFileSync } from "node:fs";
const argv = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(argv) + "\\n");
const hold = () => new Promise((resolve) => setTimeout(resolve, 20000));
if (argv[0] === "sessions" && argv[1] === "watch") {
  console.log(JSON.stringify({ type: "snapshot", sessions: [${JSON.stringify(session)}] }));
  await hold();
} else if (argv[0] === "sessions" && argv[1] === "turns") {
  console.log(${JSON.stringify(JSON.stringify(turns))});
  await hold();
} else if (argv[0] === "dispatch") {
  const stdin = await Bun.stdin.text();
  writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv, stdin }));
  console.log(JSON.stringify({ sessionId: argv[2], status: "queued", messageId: "m-1" }));
} else process.exitCode = 1;
`,
        { mode: 0o755 },
      );
      let output = "";
      let raw = "";
      let mark = 0;
      const decoder = new TextDecoder();
      const steps: [string, string][] = [
        ["⚑ running", "\x1b[C"],
        ["⚑ Permission · Run bun test", "\r"],
        ["Permission request", "\r"],
        ["r reply", "r"],
        // q, ↓ and F3 go to the open input and do not act.
        ["queue follow-up", "q\x1b[B\x1bOR"],
        ["› q▏", "\x1b[200~line one\rline two\x1b[201~"],
        ["line two▏", "\r"],
        ["Reply queued", "q"],
      ];
      const child = Bun.spawn(
        [process.execPath, join(import.meta.dir, "../src/cli.ts")],
        {
          env: {
            ...process.env,
            HOME: root,
            LOSOFT_TAUBE_HOME: join(root, ".taube"),
            XDG_CONFIG_HOME: root,
            PATH: [root, process.env.PATH].join(delimiter),
          },
          terminal: {
            cols: 100,
            rows: 30,
            data(terminal, bytes) {
              const text = decoder.decode(bytes, { stream: true });
              raw += text;
              output += Bun.stripANSI(text);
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
          "dispatch",
          "--session",
          running.id,
          "--dispatcher",
          "desk",
          "--detach",
          "--output",
          "json",
        ],
        stdin: "qline one\nline two",
      });
      // The sent reply shows at once as queued in the timeline.
      expect(output).toMatch(/┃ {3}queued/);
      expect(output).not.toContain("Enter Stop");
      const calls = (await Bun.file(log).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as string[]);
      expect(calls.some((argv) => argv[0] === "dispatch")).toBe(true);
      expect(
        calls.filter((argv) => argv.some((arg) => /permission/.test(arg))),
      ).toEqual([]);
      expect(raw).toContain("\x1b[?2004h");
      expect(raw).toContain(
        "\x1b[?2004l\x1b[?1006l\x1b[?1000l\x1b[0m\x1b[?25h\x1b[?1049l",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
