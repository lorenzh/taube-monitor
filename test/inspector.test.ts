import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDashboard } from "../src/dashboard.ts";
import { projectSession } from "../src/monitor.ts";
import { transcriptText } from "../src/session-presentation.ts";
import type { MonitorSession } from "../src/state/session.ts";
import { clip, wrapText } from "../src/terminal-chrome.ts";
import {
  createGroupReaders,
  createTurnReader,
  sampleTranscript,
  type Transcript,
  type Turn,
} from "../src/turns.ts";

const first: MonitorSession = {
  id: "sample-01",
  acpSessionId: "shared-acp",
  target: "test",
  status: "running",
};
const second: MonitorSession = {
  ...first,
  id: "sample-02",
  target: "other-harness",
};
const turn: Turn = {
  number: 1,
  startedAt: new Date(2026, 0, 1, 10).toISOString(),
  finishedAt: null,
  status: "running",
  stopReason: null,
  prompt: "Check the sample timestamps.",
  response: "Partial café",
};

function childFor(script: string) {
  return Bun.spawn([process.execPath, "-e", script], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function until(predicate: () => boolean) {
  const end = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() >= end)
      throw new Error("Timed out waiting for inspector state.");
    await Bun.sleep(5);
  }
}

test("reads only the inspected ID with the watch scope and drains the final UTF-8 snapshot", async () => {
  const snapshots: (Pick<
    Extract<Transcript, { kind: "ready" }>,
    "sessionId" | "turns" | "messages"
  > & { available: boolean })[] = [
    { sessionId: first.id, available: true, turns: [] },
    { sessionId: first.id, available: true, turns: [turn] },
    {
      sessionId: first.id,
      available: true,
      messages: [
        { messageId: "approach", status: "delivered", turnNumber: 2 },
        { messageId: "alternate", status: "discarded", turnNumber: null },
      ],
      turns: [
        { ...turn, status: "completed", response: "Final café" },
        {
          ...turn,
          number: 2,
          messageId: "approach",
          status: "completed",
          prompt: "And the results?",
          response: "Also checked.",
        },
      ],
    },
  ];
  const data = snapshots.map((s) => JSON.stringify(s)).join("\n");
  const calls: string[][] = [];
  const views: (Transcript | undefined)[] = [];
  const reader = createTurnReader(
    { kind: "dispatcher", id: "example & scope" },
    () => views.push(reader.view),
    (argv) => {
      calls.push(argv);
      return childFor(
        `const bytes = Buffer.from(${JSON.stringify(data)}); const split = bytes.indexOf("é") + 1; process.stdout.write(bytes.subarray(0, split)); await Bun.sleep(20); process.stdout.write(bytes.subarray(split));`,
      );
    },
  );
  try {
    reader.inspect(undefined);
    expect(calls).toEqual([]);
    reader.inspect(first);
    expect(reader.view?.kind).toBe("loading");
    await until(() => views.length === 3);
    expect(views[1]).toEqual({
      sessionId: first.id,
      kind: "ready",
      turns: [turn],
    });
    expect(reader.view).toEqual({
      sessionId: first.id,
      kind: "ready",
      turns: snapshots[2].turns,
      messages: snapshots[2].messages,
    });
    const dashboard = createDashboard();
    dashboard.render([first], "local", 92, 65, Date.now());
    dashboard.key("enter");
    const detail = Bun.stripANSI(
      dashboard.render([first], "local", 92, 65, Date.now(), reader.view),
    );
    expect(detail).toContain("┃ › And the results?");
    expect(detail).toContain("Follow-up alternate · discarded");
    for (let n = 0; n < 20; n++)
      reader.inspect({ ...first, status: "completed" });
    await Bun.sleep(10);
    expect(calls).toEqual([
      [
        "sessions",
        "turns",
        first.id,
        "--watch",
        "--dispatcher",
        "example & scope",
      ],
    ]);
  } finally {
    await reader.close();
  }
});

test("reaps each old watcher before a switch, ignores its late output, and keeps reading through Help", async () => {
  const dashboard = createDashboard();
  const data = [first, second];
  const children: ReturnType<typeof childFor>[] = [];
  const calls: string[] = [];
  const previousExit: (number | null)[] = [];
  const views: (Transcript | undefined)[] = [];
  const reader = createTurnReader(
    { kind: "mine" },
    () => views.push(reader.view),
    (argv) => {
      expect(argv.at(-1)).toBe("--mine");
      const id = argv[2];
      calls.push(id);
      if (children.length) previousExit.push(children.at(-1)?.exitCode ?? null);
      const snapshot = JSON.stringify({
        sessionId: id,
        available: true,
        turns: [turn],
      });
      const update = JSON.stringify({
        sessionId: id,
        available: true,
        turns: [{ ...turn, response: "Updated through Help" }],
      });
      const child = childFor(
        `process.on("SIGTERM", () => { console.log(${JSON.stringify(snapshot)}); setTimeout(() => process.exit(0), 30); }); process.on("SIGUSR2", () => console.log(${JSON.stringify(update)})); console.log(${JSON.stringify(snapshot)}); setInterval(() => {}, 5000);`,
      );
      children.push(child);
      return child;
    },
  );
  function sync(sessions: MonitorSession[]) {
    const frame = dashboard.render(sessions, "test", 138, 30, 0, reader.view);
    reader.inspect(
      sessions.find((s) => s.id === dashboard.inspectedSessionId()),
    );
    return Bun.stripANSI(frame);
  }
  try {
    sync(data);
    dashboard.key("enter");
    sync(data);
    await until(() => views.length === 1);
    sync([second]);
    expect(reader.view).toEqual({ sessionId: second.id, kind: "loading" });
    await until(() => views.length === 2);
    expect(views.map((view) => view?.sessionId)).toEqual([first.id, second.id]);
    expect(previousExit).toEqual([0]);
    dashboard.key("m");
    dashboard.key("end");
    expect(sync([second])).toContain(turn.response);
    dashboard.key("?");
    expect(sync([second])).toContain("Keyboard help");
    expect(dashboard.inspectedSessionId()).toBe(second.id);
    children[1].kill("SIGUSR2");
    await until(() => views.length === 3);
    expect(sync([second])).toContain("Keyboard help");
    expect(reader.view).toMatchObject({
      turns: [{ response: "Updated through Help" }],
    });
    expect(calls).toEqual([first.id, second.id]);
    dashboard.key("escape");
    expect(sync([second])).toContain("Updated through Help");
    dashboard.key("escape");
    sync([second]);
    expect(dashboard.inspectedSessionId()).toBeUndefined();
    await reader.close();
    expect(children.map((child) => child.exitCode)).toEqual([0, 0]);
    expect(reader.view).toBeUndefined();
    expect(calls).toEqual([first.id, second.id]);
  } finally {
    await reader.close();
  }
});

test("shows safe diagnostics and keeps empty, legacy, and unsupported states distinct", async () => {
  for (const [script, kind, message] of [
    [
      `console.log(JSON.stringify({ sessionId: "sample-01", available: false, turns: [] }))`,
      "unavailable",
      "older session",
    ],
    [
      `console.log(JSON.stringify({ sessionId: "sample-01", available: true, turns: [] }))`,
      "ready",
      "No turns yet",
    ],
    [
      `console.error("Unknown subcommand 'turns' in /example-private"); process.exit(1)`,
      "unsupported",
      "does not support",
    ],
    [
      `console.log("Usage: taube sessions [--mine|--all]")`,
      "unsupported",
      "does not support",
    ],
    [
      `console.error("Could not read /example-private"); process.exit(1)`,
      "error",
      "Unable to read",
    ],
    [
      `console.log('{"sessionId":"another","available":true,"turns":[]}')`,
      "error",
      "Unable to read",
    ],
    [`console.log('{"example-private":')`, "error", "Unable to read"],
    [
      `process.stdout.write(Buffer.from([0xff, 10]))`,
      "error",
      "Unable to read",
    ],
  ] as const) {
    let calls = 0;
    const reader = createTurnReader(
      { kind: "all" },
      () => {},
      (argv) => {
        expect(argv.at(-1)).toBe("--all");
        calls++;
        return childFor(script);
      },
    );
    try {
      reader.inspect(first);
      await until(() => reader.view?.kind === kind);
      const dashboard = createDashboard();
      dashboard.render([first], "Offline", 80, 20, 0);
      dashboard.key("enter");
      const screen = dashboard.render(
        [first],
        "Offline",
        80,
        20,
        0,
        reader.view,
      );
      expect(screen).toContain(message);
      expect(screen).not.toContain("example-private");
      reader.inspect(first);
      await Bun.sleep(10);
      expect(calls).toBe(1);
    } finally {
      await reader.close();
    }
  }
});

test("renders timestamped prompt and answer paragraphs, sanitizes controls and scrolls to the follow-up", () => {
  const dashboard = createDashboard({ dateTimeFormat: "en-GB" });
  const marker = "Visible café 👩‍💻";
  const lines = Array.from({ length: 80 }, (_, i) => `Sample line ${i + 1}`);
  const transcript: Transcript = {
    sessionId: first.id,
    kind: "ready",
    turns: [
      {
        ...turn,
        status: "completed",
        prompt: "Position\r\n\r\n    four spaces",
        response: [
          `${marker}\x1b]0;hidden-title\x07\x1b[2J\u202e`,
          ...lines,
        ].join("\n"),
      },
      {
        ...turn,
        number: 2,
        prompt: "Check results",
        response: `${"x".repeat(90)}TAIL`,
      },
    ],
  };
  const data = [first, second];
  function render(view?: Transcript, w = 40, h = 21) {
    const raw = dashboard.render(
      data,
      "Offline",
      w,
      h,
      Date.parse(turn.startedAt),
      view,
    );
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Only dashboard SGR sequences are allowed.
    const frame = raw.replace(/\x1b\[[0-9;]+m/g, "");
    expect(frame.replaceAll("\n", "")).not.toMatch(/[\p{Cc}\p{Bidi_Control}]/u);
    expect(frame.split("\n").every((s) => Bun.stringWidth(s) <= w)).toBe(true);
    return frame;
  }
  expect(render(transcript)).not.toContain(marker);
  expect(dashboard.inspectedSessionId()).toBeUndefined();
  dashboard.key("enter");
  expect(dashboard.inspectedSessionId()).toBe(first.id);
  expect(render()).toContain("Loading turns");
  dashboard.key("m");
  render(transcript, 40, 36);
  dashboard.key("previoustab");
  dashboard.key("enter");
  const detail = render(transcript, 40, 36);
  expect(detail).toContain("┃ › Position");
  expect(detail).toContain("┃       four spaces");
  expect(detail).toContain(marker);
  const frames: string[] = [];
  for (let i = 0; i < 22; i++) {
    frames.push(render(transcript));
    dashboard.key("pagedown");
  }
  const visible = frames.join("\n");
  for (const value of [
    "✓ completed",
    "Position",
    "    four spaces",
    marker,
    ...lines,

    "Check results",
    "TAIL",
  ])
    expect(visible).toContain(value);
  expect(visible).not.toMatch(/hidden-title|\[2J|\u202e/);
  dashboard.key("home");
  expect(render(transcript, 40, 36)).toContain("┃ › Position");
  dashboard.key("end");
  const scrolled = render(transcript);
  expect(scrolled).toContain("TAIL");
  dashboard.key("?");
  expect(render(transcript)).toContain("Keyboard help");
  for (const key of ["home", "pagedown", "down", "pageup", "m", "enter"])
    dashboard.key(key);
  expect(dashboard.inspectedSessionId()).toBe(first.id);
  dashboard.key("escape");
  expect(render(transcript)).toBe(scrolled);
  expect(render({ ...transcript, sessionId: second.id })).toBe(scrolled);
  dashboard.key("escape");
  expect(render(transcript)).not.toContain("Position");
});

test("switches transcript presentation within details using the same snapshot", () => {
  const dashboard = createDashboard();
  const prompt = '{"sample":[-0,1e+20]}';
  const response = '[{"value":9007199254740993}]';
  const transcript: Transcript = {
    sessionId: first.id,
    kind: "ready",
    turns: [{ ...turn, prompt, response }],
  };
  const sessions = [first];
  const render = (height = 33) =>
    Bun.stripANSI(
      dashboard.render(sessions, "Offline", 80, height, 0, transcript),
    );

  const board = render();
  dashboard.key("m");
  expect(render()).toBe(board);
  dashboard.key("/");
  dashboard.key("text:m");
  expect(render()).toContain("Search / m");
  dashboard.key("escape");
  dashboard.key("enter");
  const formatted = render();
  for (const value of [
    "Formatted",
    "m mode",
    '"sample": [',
    '"value": 9007199254740993',
  ])
    expect(formatted).toContain(value);
  dashboard.key("m");
  const plain = render();
  for (const value of ["Plain", prompt, response])
    expect(plain).toContain(value);

  dashboard.key("m");
  expect(render()).toBe(formatted);
  render(12);
  dashboard.key("tab");
  expect(render(12)).toContain('"sample"');
  dashboard.key("m");
  expect(render(12)).toContain(prompt);
  expect(render(12)).not.toContain(first.id);
  dashboard.key("?");
  expect(render(48)).toContain("Switch between Formatted and Plain");
});

test("renders Markdown and JSON fences in both roles and restores their plain source", () => {
  const dashboard = createDashboard();
  const transcript: Transcript = {
    sessionId: first.id,
    kind: "ready",
    turns: [
      {
        ...turn,
        prompt: '**Confirm the sample**\n\n```json\n{"module":2}\n```',
        response: '**Sample confirmed**\n\n```json\n{"sample":-0}\n```',
      },
    ],
  };
  const sessions = [first];
  const render = () =>
    Bun.stripANSI(dashboard.render(sessions, "Offline", 80, 45, 0, transcript));

  render();
  dashboard.key("enter");
  render();
  dashboard.key("enter");
  const formatted = render();
  expect(formatted).toContain("Confirm the sample");
  expect(formatted).not.toContain("**Confirm the sample**");
  expect(formatted).toContain('"module": 2');
  expect(formatted).toContain("Sample confirmed");
  expect(formatted).not.toContain("**Sample confirmed**");
  expect(formatted).toContain('"sample": -0');

  dashboard.key("m");
  const plain = render();
  for (const value of [
    "**Confirm the sample**",
    '{"module":2}',
    "**Sample confirmed**",
    "```json",
    '{"sample":-0}',
  ])
    expect(plain).toContain(value);
  dashboard.key("p");
  expect(render()).toContain("(+2 lines)");
  expect(transcript.turns[0].prompt).toBe(
    '**Confirm the sample**\n\n```json\n{"module":2}\n```',
  );
});

test("hard wraps long Unicode text without losing words, indentation or graphemes", () => {
  const prompt = "    sample text with    interior spaces   ";
  const response = "界👩‍💻e\u0301".repeat(15);
  expect(transcriptText(prompt, 18)).toEqual([
    "    sample text",
    "with    interior",
    "spaces   ",
  ]);
  const text = transcriptText(response, 18);
  expect(text.join("")).toBe(response);
  for (const line of text) {
    expect(Bun.stringWidth(line)).toBeLessThanOrEqual(18);
    expect(line).not.toMatch(/^[\u200d\u0301]|\u200d$/u);
  }
});

test("renders a live Markdown answer safely at narrow widths with and without color", () => {
  const prompt = "## Literal **prompt**";
  const response = [
    "## Approach",
    "",
    "[Reference](javascript:example) and *emphasis*.",
    "\x1b]8;;https://example.test\x1b\\Label\x1b]8;;\x1b\\",
    "\x1b]52;c;hidden-clipboard\x07\x1b[2J\u202e",
    "&#x1b;[31m &#x202e; &#x9b; &#x7f; &Tab;",
    "",
    "```ts",
    `  const module = "${"界".repeat(24)}TAIL";`,
  ].join("\n");
  const transcript: Transcript = {
    sessionId: first.id,
    kind: "ready",
    turns: [{ ...turn, prompt, response }],
  };
  const dashboard = createDashboard();
  const sessions = [first];
  dashboard.render(sessions, "Offline", 28, 42, 0);
  dashboard.key("enter");

  const saved = process.env.NO_COLOR;
  try {
    delete process.env.NO_COLOR;
    for (const width of [28, 13, 1]) {
      const raw = dashboard.render(
        sessions,
        "Offline",
        width,
        240,
        0,
        transcript,
      );
      // biome-ignore lint/suspicious/noControlCharactersInRegex: Only SGR is allowed in the frame.
      const plain = raw.replace(/\x1b\[[0-9;]+m/g, "");
      expect(plain.replaceAll("\n", "")).not.toMatch(
        /[\p{Cc}\p{Bidi_Control}]/u,
      );
      expect(
        plain.split("\n").every((line) => Bun.stringWidth(line) <= width),
      ).toBe(true);
      expect(plain).not.toContain("hidden-clipboard");
      if (width === 28) {
        expect(plain).toContain("Literal prompt");
        expect(plain).not.toContain(prompt);
        expect(plain).toContain("javascript:example");
        expect(plain).toContain("emphasis");
        expect(plain).toContain("Label");
        expect(plain).toContain('TAIL";');
        expect(raw).toContain("\x1b[3memphasis\x1b[23m");
        // biome-ignore lint/suspicious/noControlCharactersInRegex: Check the reset before frame padding.
        expect(raw).toMatch(/Approach[^\n]*\[0m +\x1b\[2m │/);
      }
    }

    dashboard.render(sessions, "Offline", 28, 42, 0, transcript);
    process.env.NO_COLOR = "1";
    const plain = dashboard.render(sessions, "Offline", 28, 42, 0, transcript);
    expect(plain.replaceAll("\n", "")).not.toMatch(/[\p{Cc}\p{Bidi_Control}]/u);
    expect(plain).toContain("Approach");
    expect(plain).toContain("--------");
    expect(plain).toContain("Literal prompt");
    expect(plain).not.toContain(prompt);
    expect(plain).toContain('TAIL";');
    expect(transcript.turns[0].response).toBe(response);
  } finally {
    if (saved === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = saved;
  }
});

test("keeps Unicode graphemes intact when a Markdown row wraps", () => {
  const dashboard = createDashboard();
  const sessions = [first];
  const sample = "界👩‍💻e\u0301".repeat(16);
  const view: Transcript = {
    sessionId: first.id,
    kind: "ready",
    turns: [{ ...turn, response: `**${sample}**` }],
  };
  dashboard.render(sessions, "Offline", 25, 33, 0);
  dashboard.key("enter");
  const frame = Bun.stripANSI(
    dashboard.render(sessions, "Offline", 25, 40, 0, view),
  );
  const body = frame
    .split("\n")
    .filter((line) => /界|👩|💻|\u200d|\u0301/u.test(line));
  expect(body.map((line) => line.slice(1, -1).trim()).join("")).toBe(sample);
  expect(body.every((line) => Bun.stringWidth(line) <= 25)).toBe(true);
});

test("offline transcripts follow the three synthetic session records", () => {
  for (const [id, acpSessionId, topic] of [
    ["sample-01", "acp-cat-01", "Review"],
    ["sample-02", "acp-qa-02", "test suite"],
    ["sample-03", "acp-doc-03", "README"],
  ]) {
    const session = { ...first, id, acpSessionId, startedAt: turn.startedAt };
    const view = sampleTranscript(session);
    expect(view?.kind).toBe("ready");
    if (view?.kind !== "ready") throw new Error();
    expect(view.turns[0].prompt).toContain(topic);
    const partial = view.turns.at(-1)?.response ?? "";
    const finished = sampleTranscript({ ...session, status: "completed" });
    if (finished?.kind !== "ready") throw new Error();
    expect(finished.turns.at(-1)?.status).toBe("completed");
    expect(finished.turns.at(-1)?.response.startsWith(partial)).toBe(true);
    if (id === "sample-01") {
      const dashboard = createDashboard();
      dashboard.render([session], "Offline", 56, 75, 0);
      dashboard.key("enter");
      dashboard.render([session], "Offline", 56, 75, 0, finished);
      dashboard.key("up");
      dashboard.key("enter");
      const screen = Bun.stripANSI(
        dashboard.render([session], "Offline", 56, 75, 0, finished),
      );
      expect(finished.turns[0].response).toStartWith("## Parser review");
      expect(screen).toContain("Parser review");
      expect(screen).toContain("Both cases match the catalog schema.");
      expect(screen).toContain("Missing names are skipped.");
      expect(screen).toMatch(/Index *[│|] Pass/);
      expect(screen).toContain("  checked 2 records");
      expect(screen).not.toMatch(/## Parser|\*\*catalog|```/);
    }
  }
});

test("puts all session metadata before the first turn and preserves long working paths", () => {
  const ui = createDashboard({ dateTimeFormat: "en-GB" });
  const cwd = "/work/projects/checkouts/session-monitor/parser";
  const id = "taube-dispatch-review-0123456789abcdef";
  const callerProject = "/caller/projects/checkouts/session-monitor/planner";
  const callerCwd = `${callerProject}/commands`;
  const sessions = [
    {
      ...first,
      id,
      cwd,
      acpSessionId: "acp-review",
      dispatcherProject: callerProject,
      dispatcherCwd: callerCwd,
      requestId: "review",
      model: "example",
      effort: "medium",
      dispatcher: "local",
      startedAt: turn.startedAt,
      finishedAt: turn.startedAt,
      exitCode: 0,
      contextWindow: { used: 0, size: 4096 },
    },
  ];
  const view: Transcript = {
    kind: "ready",
    sessionId: id,
    turns: [
      {
        ...turn,
        prompt: "Check the sample timestamps against the event log.",
      },
    ],
  };
  const draw = (width: number) =>
    Bun.stripANSI(ui.render(sessions, "Offline", width, 54, 0, view));
  draw(90);
  ui.key("right");
  const frame = draw(90);
  const firstTurn = frame.indexOf("┃ ›");
  for (const label of [
    id,
    "acp-review",
    cwd,
    "Target cwd",
    "ACP session",
    "Taube ID",
    callerProject,
    callerCwd,
    "Harness",
    "Status",
    "Alias",
    "Model",
    "Effort",
    "Dispatcher",
    "Duration",
    "Started",
    "Finished",
    "Exit code",
    "0 / 4,096 tokens",
  ]) {
    expect(frame.indexOf(label)).toBeGreaterThanOrEqual(0);
    expect(frame.indexOf(label)).toBeLessThan(firstTurn);
  }
  expect(frame.slice(0, firstTurn)).not.toMatch(/\bTurns\b/);
  expect(frame).toMatch(/│ Session \/ run +│\n│ ACP session +acp-review/);
  expect(frame).toMatch(/│ Caller \/ dispatcher +│\n│ Caller host +unknown/);
  expect(frame).toMatch(/│ Directories +│\n│ Project +\/caller/);
  const firstPrompt = frame.indexOf(view.turns[0].prompt);
  expect(firstPrompt).toBeGreaterThan(firstTurn);
  expect(frame.indexOf(turn.response)).toBeGreaterThan(firstPrompt);
  for (const width of [80, 100, 120]) {
    const wide = draw(width);
    expect(wide).toMatch(/Harness test {3}Model example {3}Effort medium/);
    expect(wide).toMatch(
      /Status running {3}Duration — {3}Started 01\/01\/2026 · 10:00:00/,
    );
    expect(wide).toMatch(/Context +0% +┄+ +0 \/ 4,096 tokens/);
    expect(wide.indexOf("Context")).toBeLessThan(wide.indexOf("ACP session"));
    expect(wide).toMatch(/Exit code +0/);
    expect(wide).toContain(view.turns[0].prompt);
  }
  const narrow = draw(79);
  expect(narrow).toMatch(/│ Harness test {3}Model example {3}Effort medium +│/);
  expect(narrow).toMatch(/│ Status running {3}Duration —/);
  expect(draw(99)).toMatch(/│ Session \/ run +│/);
  expect(draw(100)).toMatch(/│ Session \/ run +Caller \/ dispatcher/);
  expect(draw(100)).toMatch(/│ ACP session +acp-review +Caller host +unknown/);
  const rows = draw(27)
    .split("\n")
    .map((row) => row.slice(2, -2).trim())
    .join("");
  for (const value of [id, cwd, callerProject, callerCwd]) {
    expect(rows).toContain(value);
  }
});

test("groups only equal directory values and identifies a dispatcher matching the caller", () => {
  const ui = createDashboard();
  const path = "/demo/catalog";
  const callerId = "00000000-0000-4000-8000-000000000001";
  const dispatcher = `example:${callerId}`;
  const session: MonitorSession = {
    ...first,
    dispatcherProject: path,
    dispatcherCwd: path,
    cwd: path,
    dispatcher,
    caller: { host: "example", conversationId: callerId, source: "provided" },
  };
  const draw = (columns: number, overrides?: Partial<MonitorSession>) =>
    Bun.stripANSI(
      ui.render([{ ...session, ...overrides }], "Offline", columns, 50, 0),
    );
  draw(120);
  ui.key("right");
  const wide = draw(120);
  expect(wide.matchAll(new RegExp(callerId, "g")).toArray()).toHaveLength(1);
  expect(wide).toMatch(/Caller ID +00000000/);
  expect(wide).toMatch(/Caller source +provided/);
  expect(wide).toMatch(/Dispatcher +Same as caller \(host:ID\)/);
  expect(wide).toMatch(
    /Project \+ Invocation cwd \+ Target cwd +\/demo\/catalog/,
  );
  expect(wide.split(path)).toHaveLength(2);
  const narrow = draw(34);
  expect(narrow).toMatch(
    /│ Project \+ Invocation cwd \+ +│\n│ Target cwd +\/demo\/catalog/,
  );
  expect(narrow.split(path)).toHaveLength(2);

  const different = draw(132, {
    dispatcher: "secondary:00000000-0000-4000-8000-000000000002",
    dispatcherCwd: `${path}/tasks`,
  });
  expect(different).toContain(callerId);
  expect(different).toMatch(
    /Dispatcher +secondary:00000000-0000-4000-8000-000000000002/,
  );
  expect(different).toMatch(/Project \+ Target cwd +\/demo\/catalog +│/);
  expect(different).toMatch(/Invocation cwd +\/demo\/catalog\/tasks/);

  const fallback = draw(120, { dispatcherProject: undefined, cwd: undefined });
  expect(fallback).toMatch(/Project \+ Invocation cwd +\/demo\/catalog/);
  expect(fallback).not.toContain("Target cwd");
});

test("rewraps Unicode detail values in terminal cells and strips controls on resize", () => {
  const ui = createDashboard();
  const unit = "界e\u0301👩🏽‍💻";
  const id = `sample-${unit.repeat(20)}-session`;
  const cwd = `/work/${unit.repeat(24)}/workspace`;
  const dispatcherProject = `/caller/${unit.repeat(12)}/root`;
  const dispatcherCwd = `${dispatcherProject}/tasks`;
  const requestId = `req-${unit.repeat(22)}-request`;
  const dispatcher = `router-${unit.repeat(21)}-dispatcher`;
  const callerId = `caller-${unit.repeat(15)}-conversation`;
  const model = `model-${unit.repeat(19)}-example`;
  const sessions = [
    {
      ...first,
      id,
      cwd,
      dispatcherProject,
      dispatcherCwd,
      requestId: `\x1b[2J${requestId}`,
      dispatcher,
      caller: { host: "example", conversationId: callerId },
      target: `\x1b]0;injected-title\x07${unit}`,
      model,
    },
  ];
  const draw = (width: number) => ui.render(sessions, "Offline", width, 100, 0);
  draw(80);
  ui.key("right");
  for (const width of [80, 27, 120, 79, 80]) {
    const rendered = draw(width);
    const plain = Bun.stripANSI(rendered);
    expect(rendered).not.toContain("\x1b[2J");
    expect(rendered).not.toContain("injected-title");
    const rows = plain.split("\n");
    expect(rows.every((row) => Bun.stringWidth(row) === width)).toBe(true);
    const body = rows.filter((row) => row.startsWith("│ "));
    const content = body.map((row) => row.slice(2, -2));
    const sessionRow = content.findIndex((row) => row.startsWith("Session /"));
    const directoryRow = content.findIndex((row) =>
      row.startsWith("Directories"),
    );
    const identification = content.slice(sessionRow, directoryRow);
    const callerColumn = content[sessionRow].indexOf("Caller / dispatcher");
    const join = (lines: string[]) => lines.map((row) => row.trim()).join("");
    const identity =
      callerColumn < 0
        ? join(identification)
        : join(identification.map((row) => clip(row, callerColumn, "")));
    const origin =
      callerColumn < 0
        ? join(identification)
        : join(
            identification.map((row) =>
              row.slice(clip(row, callerColumn, "").length),
            ),
          );
    expect(identity).toContain(id);
    expect(identity).toContain(requestId);
    expect(origin).toContain(callerId);
    expect(origin).toContain(dispatcher);
    for (const value of [cwd, dispatcherProject, dispatcherCwd]) {
      expect(join(content.slice(directoryRow))).toContain(value);
    }
    expect(plain).not.toMatch(/Started|Finished|Exit code/);
    expect(plain).toMatch(/Effort +—/);
    expect(plain).toMatch(/Context +—/);
    const modelRows = body.slice(
      body.findIndex((row) => row.includes("Model")),
    );
    const modelText = modelRows
      .map((row) => row.slice(2, -2).split("   Effort")[0].trim())
      .join("");
    expect(modelText).toContain(model);
  }
});

test.each(["claude-acp", "claude"])(
  "the overview groups only linked runs when resuming under %s",
  (target) => {
    const original = {
      ...first,
      target: "claude-acp",
      status: "completed" as const,
    };
    const resumed = {
      ...first,
      target,
      id: "resumed",
      requestId: "resumed",
      resumedFromSessionId: original.id,
    };
    const independent = {
      ...resumed,
      id: "unlinked",
      requestId: "unlinked",
      resumedFromSessionId: undefined,
    };
    const dashboard = createDashboard();
    dashboard.render([original], "test", 120, 35, 0);
    dashboard.key("enter");
    dashboard.render([original, resumed, independent], "test", 120, 35, 0);
    expect(dashboard.inspectedSessionId()).toBe(resumed.id);
    dashboard.key("escape");
    const list = Bun.stripANSI(
      dashboard.render([original, resumed, independent], "test", 120, 35, 0),
    );
    expect(list).toContain("resumed");
    expect(list).toContain("unlinked");
    expect(list).not.toContain(original.id);
  },
);

test.each(["claude-acp", "claude"])(
  "loads and renumbers all linked prompts and receipts when resuming under %s",
  async (target) => {
    const source = {
      ...first,
      target: "claude-acp",
      status: "completed" as const,
    };
    const resumed = {
      ...first,
      target,
      id: "resumed",
      resumedFromSessionId: source.id,
    };
    const unlinked = { ...source, id: "unlinked" };
    const argv: string[][] = [];
    const reader = createTurnReader(
      { kind: "mine" },
      () => {},
      (call) => {
        argv.push(call);
        const id = call[2];
        return childFor(
          `console.log(${JSON.stringify(
            JSON.stringify({
              sessionId: id,
              available: true,
              turns: [{ ...turn, prompt: id, messageId: id }],
              messages: [{ messageId: id, status: "delivered", turnNumber: 1 }],
            }),
          )})`,
        );
      },
    );
    try {
      reader.inspect(resumed, [resumed, source, unlinked]);
      await until(() => reader.view?.kind === "ready");
      expect(reader.view).toMatchObject({
        sessionId: resumed.id,
        turns: [
          {
            number: 1,
            sourceTurnNumber: 1,
            prompt: source.id,
            runId: source.id,
          },
          {
            number: 2,
            sourceTurnNumber: 1,
            prompt: resumed.id,
            runId: resumed.id,
          },
        ],
        messages: [{ turnNumber: 1 }, { turnNumber: 2 }],
      });
      expect(argv).toEqual([
        ["sessions", "turns", source.id, "--mine"],
        ["sessions", "turns", resumed.id, "--watch", "--mine"],
      ]);
    } finally {
      await reader.close();
    }
  },
);

test("steps to the previous or next listed session while details stay open", () => {
  const dashboard = createDashboard();
  const sessions = [
    { ...first, id: "alpha", requestId: "alpha" },
    { ...first, id: "beta", requestId: "beta" },
  ];
  const render = () =>
    Bun.stripANSI(dashboard.render(sessions, "Offline", 100, 30, 0));
  render();
  dashboard.key("enter");
  const opened = dashboard.inspectedSessionId();
  expect(opened).toBeDefined();
  expect(render()).toContain("⇧←/⇧→ session");
  dashboard.key("nextsession");
  const next = dashboard.inspectedSessionId();
  expect(next).toBeDefined();
  expect(next).not.toBe(opened);
  expect(render()).toContain("Session details");
  dashboard.key("nextsession");
  expect(dashboard.inspectedSessionId()).toBe(next);
  dashboard.key("previoussession");
  expect(dashboard.inspectedSessionId()).toBe(opened);
  expect(
    Bun.stripANSI(dashboard.render([sessions[0]], "Offline", 100, 30, 0)),
  ).not.toContain("session  ");
});

test.each([
  [
    "Invalid record in the selected turn journal.",
    "0.4.9",
    "incompatible",
    true,
  ],
  ["Invalid record in the selected turn journal.", "0.5.0", "error", true],
  ["Session not found.", "0.4.9", "error", false],
])(
  "journal compatibility: %s (%s)",
  async (diagnostic, version, kind, probe) => {
    const calls: string[][] = [];
    const reader = createTurnReader(
      { kind: "all" },
      () => {},
      (argv) => {
        calls.push(argv);
        return childFor(
          argv[0] === "--version"
            ? `console.log(${JSON.stringify(version)})`
            : `console.error(${JSON.stringify(diagnostic)});process.exit(1)`,
        );
      },
    );
    try {
      reader.inspect(first);
      await until(() => reader.view?.kind === kind);
      expect(calls.some((args) => args[0] === "--version")).toBe(probe);
    } finally {
      await reader.close();
    }
  },
);

test("bundled snapshot preserves setup-only runs, terminal states and selection time", async () => {
  const home = await mkdtemp(join(tmpdir(), "timeline-"));
  const parent = {
    ...first,
    id: crypto.randomUUID(),
    status: "failed",
    startedAt: turn.startedAt,
  };
  const child = {
    ...parent,
    id: crypto.randomUUID(),
    resumedFromSessionId: parent.id,
    status: "completed",
  };
  const calls: string[][] = [];
  const reader = createTurnReader(
    { kind: "all" },
    () => {},
    (argv) => {
      calls.push(argv);
      return Bun.spawn(
        [
          process.execPath,
          require
            .resolve("@losoft/taube/package.json")
            .replace(/package\.json$/, "dist/cli.js"),
          ...argv,
        ],
        {
          env: { ...process.env, LOSOFT_TAUBE_HOME: home },
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        },
      );
    },
  );
  try {
    await mkdir(join(home, "turns"));
    await mkdir(join(home, "sessions"));
    for (const run of [parent, child]) {
      await Bun.write(
        join(home, "sessions", `${run.id}.json`),
        JSON.stringify({ session: run }),
      );
      const entries: unknown[] = [
        {
          type: "text",
          number: 0,
          at: turn.startedAt,
          text: run === parent ? "Connecting" : "Reconnected",
        },
      ];
      if (run === child)
        entries.push(
          {
            type: "start",
            number: 1,
            startedAt: turn.startedAt,
            prompt: "Review",
          },
          { type: "text", number: 1, at: turn.startedAt, text: "Done" },
          {
            type: "end",
            number: 1,
            finishedAt: turn.startedAt,
            status: "completed",
            stopReason: "end_turn",
          },
        );
      await Bun.write(
        join(home, "turns", `${run.id}.ndjson`),
        `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`,
      );
    }
    reader.inspect(child, [parent, child]);
    await until(() => reader.view?.kind === "ready");
    expect(calls).toEqual([
      ["sessions", "turns", parent.id, "--all"],
      ["sessions", "turns", child.id, "--watch", "--all"],
    ]);
    const dashboard = createDashboard({ dateTimeFormat: "en-GB" });
    const draw = (since?: string) =>
      Bun.stripANSI(
        dashboard.render(
          [
            projectSession(child, {
              selection: { confirmedAt: since, confirmed: { effort: "high" } },
            }),
          ],
          "Offline",
          102,
          70,
          Date.parse(turn.startedAt),
          reader.view,
        ),
      );
    draw();
    dashboard.key("enter");
    expect(draw()).not.toContain("(since");
    const screen = draw(turn.startedAt);
    expect(screen).toContain("Effort high (since 10:00)");
    expect(screen).toMatch(
      /Connecting[\s\S]*✗ failed[\s\S]*Reconnected[\s\S]*┃ › Review[\s\S]*Done[\s\S]*✓ completed/,
    );
  } finally {
    await reader.close();
    await rm(home, { recursive: true, force: true });
  }
});

test("wraps at word boundaries and replaces graphemes wider than the row", () => {
  expect(wrapText("ab cd\n\n界e\u0301\n x  ", 3)).toEqual([
    "ab",
    "cd",
    "",
    "界e\u0301",
    " x ",
    " ",
  ]);
  expect(wrapText("👩‍💻e\u0301", 1)).toEqual(["�", "e\u0301"]);
});

test("drops ASCII separators at soft breaks and preserves hard-line indentation", () => {
  expect(
    wrapText(
      "Looking at the catalog schema to see which rows are dropped.",
      36,
    ),
  ).toEqual([
    "Looking at the catalog schema to see",
    "which rows are dropped.",
  ]);
  expect(wrapText("abcd   ef", 4)).toEqual(["abcd", "ef"]);
  expect(wrapText("ab  cd", 4)).toEqual(["ab", "cd"]);
  expect(wrapText("a  b\n\n  界  x", 4)).toEqual(["a  b", "", "  界", "x"]);
});

test("visible group readers load finished snapshots once and reap running children before replacement", async () => {
  const calls: string[][] = [];
  const children: ReturnType<typeof childFor>[] = [];
  const group = createGroupReaders(
    { kind: "mine" },
    () => {},
    (args) => {
      calls.push(args);
      const snapshot = JSON.stringify({
        sessionId: args[2],
        available: true,
        turns: [turn],
      });
      const child = childFor(
        `console.log(${JSON.stringify(snapshot)}); ${args.includes("--watch") ? "await Bun.sleep(20000)" : ""}`,
      );
      children.push(child);
      return child;
    },
  );
  const third = { ...first, id: "third" };
  const sessions = [first, second, third];
  try {
    await group.sync(
      [
        { session: first, live: true },
        { session: second, live: false },
      ],
      sessions,
    );
    await until(
      () =>
        group.views().get(first.id)?.kind === "ready" &&
        group.views().get(second.id)?.kind === "ready",
    );
    await group.sync([{ session: third, live: true }], sessions);
    await until(() => group.views().get(third.id)?.kind === "ready");
    expect(children[0].signalCode ?? children[0].exitCode).not.toBeNull();
    expect(calls).toEqual([
      ["sessions", "turns", first.id, "--watch", "--mine"],
      ["sessions", "turns", second.id, "--mine"],
      ["sessions", "turns", third.id, "--watch", "--mine"],
    ]);
  } finally {
    await group.sync([], sessions);
  }
  expect(group.views().size).toBe(0);
  expect(
    children.every((c) => c.signalCode !== null || c.exitCode !== null),
  ).toBe(true);
});
