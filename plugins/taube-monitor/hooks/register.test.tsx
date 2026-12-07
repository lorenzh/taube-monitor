import type { On } from "claude-code";
import { expect, mock, test } from "claude-code/testing";

const plugin = "taube-monitor";
const pane = "taube-sessions";
const cwd = "/sample/catalog";
const props = {
  title: "Taube sessions",
  isFocused: true,
  bodyColumns: 40,
  placement: "dock" as const,
  scroll: { offset: 0, bodyRows: 10 },
  view: {},
};

function host(on: On, env: Record<string, string> = {}) {
  const clock = mock.clock(on);
  mock.env(on, env);
  const state = {
    id: "first",
    status: "running",
    pruned: false,
    fail: false,
    failTurns: false,
    remote: false,
    extraRows: 0,
    cwd,
    switchEachRead: false,
    listDelay: 0,
    active: 0,
    peak: 0,
    badTurns: false,
    turnDelay: 0,
    opened: "",
    version: "0.1.9",
    printHome: "",
    commands: [] as string[][],
  };
  on("session.end", (_, e) => ({ sessionId: e.sessionId }));
  on("session.load", (_, e) => {
    state.id = e.id ?? "new";
    // The test host implements the bind itself. The harness has no core loader.
    return { skip: "bound by test host" };
  });
  on("session.cwd", () => ({ value: state.cwd }));
  on("session.id", () => ({ value: state.id }));
  on("session.info", () => ({
    value: {
      transcriptPath: "",
      platform: "linux",
      isWorkspaceRemote: state.remote,
    },
  }));
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("command.register", (_, e) => ({ value: { command: e.name } }));
  on("ui.open", (_, e) => {
    state.opened = e.id;
    return { value: { isPlaced: true } };
  });
  function sessionList() {
    const rows = [
      { id: "first", conversationId: "first" },
      { id: "second", conversationId: "second" },
      ...Array.from({ length: state.extraRows }, (_, i) => ({
        id: `extra-${i}`,
        conversationId: "first",
      })),
    ];
    return (state.pruned ? [] : rows).map((row) => ({
      id: row.id,
      dispatcher: "shared-dispatcher",
      caller: {
        host: "claude",
        conversationId: row.conversationId,
        source: "detected",
      },
      cwd: state.cwd,
      target: "codex",
      status: state.status,
      response: "PRIVATE",
    }));
  }
  function readResponse(argv: string[]) {
    const data =
      argv[2] === "list"
        ? { sessions: sessionList() }
        : {
            sessionId: state.badTurns ? "other" : argv[3],
            available: true,
            turns: [
              {
                number: 1,
                prompt: "PRIVATE prompt",
                response: "PRIVATE answer",
                status: state.status,
              },
            ],
          };
    return {
      value: {
        exitCode:
          state.fail || (argv[2] === "turns" && state.failTurns) ? 1 : 0,
        stdout: JSON.stringify(data),
        stderr: "PRIVATE diagnostic",
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    };
  }
  function probeResponse(flag: string | undefined) {
    if (flag !== "--version" && flag !== "--print-home") return;
    return {
      value: {
        exitCode: 0,
        stdout: flag === "--version" ? state.version : state.printHome,
        stderr: "",
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    };
  }
  on("process.run", async (_, e) => {
    const argv = e.argv[0] === "env" ? e.argv.slice(3) : [...e.argv];
    state.commands.push(argv);
    const probe = probeResponse(argv[1]);
    if (probe) return probe;
    state.active++;
    state.peak = Math.max(state.peak, state.active);
    const delay = argv[2] === "list" ? state.listDelay : state.turnDelay;
    if (delay) await clock.sleep(delay);
    state.active--;
    if (state.switchEachRead)
      state.id = state.id === "first" ? "second" : "first";
    return readResponse(argv);
  });
  on("ui.render", { component: "PromptHint" }, ($, e) => {
    const { Text } = $.ui.resolve(e);
    return (
      <Text>
        {[e.props.hint, ...(e.surface === "terminal" ? [e.props.tail] : [])]
          .filter(Boolean)
          .join(" | ")}
      </Text>
    );
  });
  return { state, clock };
}

for (const surface of ["terminal", "desktop"] as const) {
  test(
    surface +
      " preserves the host hint, scopes the pane and forgets stale disclosures",
    async ($, on) => {
      const { state, clock } = host(on);
      await $.session.start({ cwd, surface, isInteractive: true });
      await clock.settle();
      expect(state.commands).toEqual([
        [
          "taube",
          "sessions",
          "list",
          "--caller-harness",
          "claude",
          "--caller-session-id",
          "first",
        ],
      ]);
      const hint = await $.ui.mount({
        plugin,
        surface,
        component: "PromptHint",
        props: {
          isDraft: false,
          isWorking: false,
          hint: "host",
          tail: "existing",
        },
      });
      expect((await hint.find({ type: "Text" }))?.text).toBe(
        surface === "terminal"
          ? "host | existing · Taube 1/1 running"
          : "host · existing · Taube 1/1 running",
      );
      await $.command.run({
        command: pane,
        args: "",
        origin: { kind: "composer" },
        presentation: { isFullscreen: true, columns: 120 },
      });
      expect(state.opened).toBe(pane);
      const ui = await $.ui.mount({
        plugin,
        surface,
        component: "Pane",
        requestId: pane,
        props,
      });
      expect(await ui.find({ key: "second" })).toBeUndefined();
      await ui.press({ key: "first" });
      expect(
        await ui.find({ text: "Directory /sample/catalog" }),
      ).toBeDefined();
      expect(state.commands).toHaveLength(1);
      expect(await ui.find({ text: /PRIVATE/ })).toBeUndefined();
      await ui.press({ key: "turns" });
      await clock.settle();
      expect(state.commands.at(-1)).toEqual([
        "taube",
        "sessions",
        "turns",
        "first",
        "--caller-harness",
        "claude",
        "--caller-session-id",
        "first",
      ]);
      expect(await ui.find({ text: "Answer · PRIVATE answer" })).toBeDefined();
      state.status = "completed";
      await clock.advance(4000);
      expect(await ui.find({ text: "Turn 1 · completed" })).toBeDefined();
      expect(await hint.find({ text: /Taube 0\/1 running/ })).toBeDefined();
      state.badTurns = true;
      await clock.advance(4000);
      expect(await ui.find({ text: "Turns unavailable" })).toBeDefined();
      expect(await ui.find({ text: /PRIVATE/ })).toBeUndefined();
      await ui.press({ key: "back" });
      expect(await ui.find({ key: "first" })).toBeDefined();
      await ui.press({ key: "first" });
      state.pruned = true;
      await clock.advance(4000);
      expect(
        await ui.find({ text: "No Taube sessions for this conversation" }),
      ).toBeDefined();
      state.pruned = false;
      state.id = "second";
      await clock.advance(4000);
      expect(state.commands.at(-1)).toEqual([
        "taube",
        "sessions",
        "list",
        "--caller-harness",
        "claude",
        "--caller-session-id",
        "second",
      ]);
      expect(await ui.find({ key: "second" })).toBeDefined();
      expect(await ui.find({ key: "first" })).toBeUndefined();
      state.fail = true;
      await clock.advance(4000);
      expect(await ui.find({ text: /Sessions stale/ })).toBeDefined();
      expect(await ui.find({ key: "second" })).toBeDefined();
      await ui.unmount();
      await hint.unmount();
    },
  );
}

test("the Claude host identity wins over inherited host signals", async ($, on) => {
  const { state, clock } = host(on, { CODEX_THREAD_ID: "another-host" });
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  expect(state.commands).toHaveLength(1);
  state.id = "";
  await clock.advance(4000);
  expect(state.commands).toHaveLength(1);
});

test("late local Desktop attachment starts polling", async ($, on) => {
  const { state, clock } = host(on, {
    TAUBE_DISPATCHER: "explicit",
    CODEX_THREAD_ID: "another-host",
  });
  on("session.attach", (_, e) => ({ clientId: e.clientId }));
  await $.session.start({ cwd, surface: null, isInteractive: false });
  await clock.settle();
  expect(state.commands).toEqual([]);
  await $.session.attach({ surface: "desktop", clientId: "local" });
  await clock.settle();
  expect(state.commands).toEqual([
    [
      "taube",
      "sessions",
      "list",
      "--caller-harness",
      "claude",
      "--caller-session-id",
      "first",
    ],
  ]);
});

test("a clear drops an in-flight turn read and exit cancels idle polling", async ($, on) => {
  const { state, clock } = host(on);
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  const ui = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "Pane",
    requestId: pane,
    props,
  });
  await ui.press({ key: "first" });
  state.turnDelay = 1000;
  await ui.press({ key: "turns" });
  await clock.settle();
  expect(state.commands.at(-1)?.[2]).toBe("turns");
  await $.session.end({
    reason: "clear",
    sessionId: "first",
    resume: { id: "first" },
  });
  state.id = "second";
  await clock.advance(1000);
  expect(await ui.find({ text: /PRIVATE/ })).toBeUndefined();
  expect(await ui.find({ key: "turns" })).toBeUndefined();
  expect(await ui.find({ key: "second" })).toBeDefined();
  await $.session.end({
    reason: "prompt_input_exit",
    sessionId: "second",
    resume: { id: "second" },
  });
  const count = state.commands.length;
  await clock.advance(12000);
  expect(state.commands).toHaveLength(count);
  await ui.unmount();
});

test("failed same-scope reads retain the page, selection and disclosed history until recovery or a scope change", async ($, on) => {
  const { state, clock } = host(on);
  state.extraRows = 6;
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  const ui = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "Pane",
    requestId: pane,
    props,
  });
  const hint = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "PromptHint",
    props: { isDraft: false, isWorking: false, hint: "host" },
  });
  await ui.press({ key: "next" });
  await ui.press({ key: "extra-5" });
  await ui.press({ key: "turns" });
  await clock.settle();
  expect(await ui.find({ text: "Answer · PRIVATE answer" })).toBeDefined();
  state.fail = true;
  await clock.advance(4000);
  expect(await ui.find({ text: "ID extra-5" })).toBeDefined();
  expect(await ui.find({ text: /Sessions stale/ })).toBeDefined();
  expect(await hint.find({ text: /stale/i })).toBeDefined();
  expect(await ui.find({ text: "Answer · PRIVATE answer" })).toBeDefined();
  state.fail = false;
  state.failTurns = true;
  await clock.advance(4000);
  expect(await ui.find({ text: /Sessions stale/ })).toBeUndefined();
  expect(await ui.find({ text: /Turns stale/ })).toBeDefined();
  expect(await ui.find({ text: "Answer · PRIVATE answer" })).toBeDefined();
  state.failTurns = false;
  await clock.advance(4000);
  expect(await ui.find({ text: /stale/i })).toBeUndefined();
  state.fail = true;
  await clock.advance(4000);
  await ui.press({ key: "back" });
  expect(await ui.find({ text: "Page 2 of 2" })).toBeDefined();
  await ui.press({ key: "extra-5" });
  await ui.press({ key: "turns" });
  await clock.settle();
  expect(await ui.find({ text: /PRIVATE/ })).toBeUndefined();
  state.id = "second";
  await clock.advance(4000);
  expect(await ui.find({ text: "Sessions unavailable" })).toBeDefined();
  expect(await ui.find({ key: "back" })).toBeUndefined();
  expect(await hint.find({ text: /running/ })).toBeUndefined();
  await ui.unmount();
  await hint.unmount();
});

test("show turns during a stale disclosure read coalesces repeated presses and catches up before the next tick", async ($, on) => {
  const { state, clock } = host(on);
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  const ui = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "Pane",
    requestId: pane,
    props,
  });
  await ui.press({ key: "first" });
  state.turnDelay = 1000;
  await ui.press({ key: "turns" });
  await clock.settle();
  const duringTurn = state.commands.length;
  for (let i = 0; i < 3; i++) {
    await ui.press({ key: "turns" });
    await ui.press({ key: "turns" });
  }
  expect(state.commands).toHaveLength(duringTurn);
  await clock.advance(2000);
  expect(await ui.find({ text: "Answer · PRIVATE answer" })).toBeDefined();
  expect(state.commands.length).toBeLessThanOrEqual(duringTurn + 2);
  expect(state.peak).toBe(1);
  await ui.unmount();
});

test("a slow list satisfies a racing disclosure once and timer ticks leave no process backlog", async ($, on) => {
  const { state, clock } = host(on);
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  const ui = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "Pane",
    requestId: pane,
    props,
  });
  await ui.press({ key: "first" });
  state.listDelay = 12001;
  await clock.advance(4000);
  await ui.press({ key: "turns" });
  await clock.advance(12001);
  expect(state.commands.map((cmd) => cmd[2])).toEqual([
    "list",
    "list",
    "turns",
  ]);
  expect(await ui.find({ text: "Answer · PRIVATE answer" })).toBeDefined();
  expect(state.peak).toBe(1);
  await ui.unmount();
});

test("session.load during an in-flight turn reads the new conversation as soon as the old process settles", async ($, on) => {
  const { state, clock } = host(on);
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  const ui = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "Pane",
    requestId: pane,
    props,
  });
  await ui.press({ key: "first" });
  state.turnDelay = 1000;
  await ui.press({ key: "turns" });
  await clock.settle();
  await $.session.load({ id: "second" });
  expect(await ui.find({ key: "first" })).toBeUndefined();
  await clock.advance(1000);
  expect(await ui.find({ key: "second" })).toBeDefined();
  expect(await ui.find({ text: /PRIVATE/ })).toBeUndefined();
  expect(state.peak).toBe(1);
  await ui.unmount();
});

test("the pane requires older Taube builds to report the configured home", async ($, on) => {
  const { state, clock } = host(on, { LOSOFT_TAUBE_HOME: "custom" });
  state.version = "0.1.7";
  state.printHome = "/sample/unrelated\n";
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  const ui = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "Pane",
    requestId: pane,
    props,
  });
  expect(
    await ui.find({ text: /Taube could not verify the configured home/ }),
  ).toBeDefined();
  expect(state.commands).toEqual([
    ["taube", "--version"],
    ["taube", "--print-home"],
  ]);
  state.printHome = `${cwd}/custom\n`;
  await clock.advance(4000);
  expect(await ui.find({ key: "first" })).toBeDefined();
  await ui.unmount();
});

for (const change of ["cwd", "id"]) {
  test(`a silent ${change} change during a failed list clears the previous disclosure`, async ($, on) => {
    const { state, clock } = host(on, {
      LOSOFT_TAUBE_HOME: "relative-data",
      TAUBE_DISPATCHER: "claude:first",
    });
    await $.session.start({ cwd, surface: "terminal", isInteractive: true });
    await clock.settle();
    const ui = await $.ui.mount({
      plugin,
      surface: "terminal",
      component: "Pane",
      requestId: pane,
      props,
    });
    await ui.press({ key: "first" });
    await ui.press({ key: "turns" });
    await clock.settle();
    expect(await ui.find({ text: "Answer · PRIVATE answer" })).toBeDefined();
    state.fail = true;
    state.listDelay = 1000;
    await clock.advance(4000);
    expect(state.active).toBe(1);
    if (change === "id") state.id = "second";
    else state.cwd += "/next";
    await clock.advance(1000);
    expect(await ui.find({ key: "first" })).toBeUndefined();
    expect(await ui.find({ text: /PRIVATE|stale/i })).toBeUndefined();
    await clock.advance(1000);
    expect(await ui.find({ text: "Sessions unavailable" })).toBeDefined();
    state.fail = false;
    state.listDelay = 0;
    await clock.advance(4000);
    expect(
      await ui.find({ key: change === "id" ? "second" : "first" }),
    ).toBeDefined();
    await ui.unmount();
  });
}

test("persistent list and turn failures back off independently and successful reads recover", async ($, on) => {
  const { state, clock } = host(on);
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  const ui = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "Pane",
    requestId: pane,
    props,
  });
  await ui.press({ key: "first" });
  await ui.press({ key: "turns" });
  await clock.settle();
  const count = (verb: string) =>
    state.commands.filter((cmd) => cmd[2] === verb).length;
  state.failTurns = true;
  await clock.advance(64000);
  expect(count("turns")).toBe(6); // initial disclosure + ticks 1, 2, 4, 8, 16
  expect(count("list")).toBe(17);
  expect(await ui.find({ text: /Turns stale/ })).toBeDefined();
  state.failTurns = false;
  await clock.advance(32000);
  expect(await ui.find({ text: /Turns stale/ })).toBeUndefined();
  state.fail = true;
  const lists = count("list");
  const turns = count("turns");
  await clock.advance(64000);
  expect(count("list") - lists).toBe(5);
  expect(count("turns")).toBe(turns);
  state.id = "second";
  state.fail = false;
  await clock.advance(4000);
  expect(await ui.find({ key: "second" })).toBeDefined();
  expect(await ui.find({ text: /PRIVATE|stale/i })).toBeUndefined();
  await ui.unmount();
});

test("a slow initial CLI read does not block the lifecycle hook", async ($, on) => {
  const { state, clock } = host(on);
  state.listDelay = 1000;
  let started = false;
  const launch = $.session
    .start({ cwd, surface: "terminal", isInteractive: true })
    .then(() => {
      started = true;
    });
  await clock.settle();
  expect(started).toBe(true);
  expect(state.active).toBe(1);
  await clock.advance(1000);
  await launch;
});

test("clear waits for the new id without starting a process for the ending conversation", async ($, on) => {
  const { state, clock } = host(on);
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  const ui = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "Pane",
    requestId: pane,
    props,
  });
  await $.session.end({
    reason: "clear",
    sessionId: "first",
    resume: { id: "first" },
  });
  await clock.advance(50);
  expect(state.commands).toHaveLength(1);
  expect(await ui.find({ key: "first" })).toBeUndefined();
  state.id = "second";
  await clock.advance(250);
  expect(await ui.find({ key: "second" })).toBeDefined();
  expect(state.commands).toHaveLength(2);
  await ui.unmount();
});

test("continuously changing scope is limited to one catch-up read per tick", async ($, on) => {
  const { state, clock } = host(on);
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  state.switchEachRead = true;
  await clock.advance(4000);
  expect(state.commands).toHaveLength(3);
  await clock.advance(4000);
  expect(state.commands).toHaveLength(5);
  expect(state.peak).toBe(1);
});

test("scope swap ends loading when both conversations have the same empty overview", async ($, on) => {
  const { state, clock } = host(on);
  state.pruned = true;
  await $.session.start({ cwd, surface: "terminal", isInteractive: true });
  await clock.settle();
  const ui = await $.ui.mount({
    plugin,
    surface: "terminal",
    component: "Pane",
    requestId: pane,
    props,
  });
  expect(
    await ui.find({ text: "No Taube sessions for this conversation" }),
  ).toBeDefined();
  state.id = "second";
  state.listDelay = 1000;
  await clock.advance(4000);
  expect(await ui.find({ text: "Loading sessions…" })).toBeDefined();
  await clock.advance(1000);
  expect(
    await ui.find({ text: "No Taube sessions for this conversation" }),
  ).toBeDefined();
  await ui.unmount();
});
