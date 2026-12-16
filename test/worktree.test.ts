import { expect, expectTypeOf, test } from "bun:test";
import { createDashboard } from "../src/dashboard.ts";
import { applyEvent, readEvents } from "../src/events.ts";
import { monitorKey, projectSession, sampleEvents } from "../src/monitor.ts";
import {
  commands,
  type Keybindings,
  presetNames,
  resolveMonitorConfig,
} from "../src/monitor-config.ts";
import {
  changesText,
  worktreeLabel,
  worktreeRows,
} from "../src/session-presentation.ts";
import { createSettingsEditor } from "../src/settings-editor.ts";
import type { MonitorSession, MonitorWorktree } from "../src/state/session.ts";
import type { RepositoryWatchFields } from "../src/taube/repository-delivery.ts";

const active = {
  id: "sample-parser",
  target: "claude",
  status: "running",
} as const;
const legacy = {
  id: "sample-review",
  target: "codex",
  status: "completed",
  dispatcher: "review",
  cwd: "/work/catalog",
} as const;
const changes = {
  exists: true,
  merged: false,
  commits: 1,
  files: 3,
  added: 24,
  removed: 6,
  uncommitted: 2,
};
const worktree = {
  path: "/work/catalog/.worktrees/fix-parser",
  branch: "taube/parser-branch",
  base: "a1b2c3d4e5f6",
  baseRef: "main",
  dirtyAtStart: true,
  rootSessionId: active.id,
  changesSeq: 1,
  changes,
};
const run: MonitorSession = {
  ...active,
  acpSessionId: "acp-parser",
  dispatcherProject: "/work/catalog",
  dispatcher: "local",
  cwd: "/work/catalog/.worktrees/fix-parser/src",
  worktree,
};

function frame(
  ui: ReturnType<typeof createDashboard>,
  sessions: MonitorSession[],
  width = 124,
) {
  return Bun.stripANSI(ui.render(sessions, "Live", width, 54, 0));
}

function withEnv(name: string, value: string | undefined, check: () => void) {
  const saved = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    check();
  } finally {
    if (saved === undefined) delete process.env[name];
    else process.env[name] = saved;
  }
}

test("worktree helpers format recorded branches, counts and terminal states", () => {
  withEnv("LC_ALL", "C.UTF-8", () => {
    expect(worktreeLabel(run)).toBe("⑂ fix-parser");
    expect(worktreeLabel(legacy)).toBeUndefined();
    expect(worktreeRows(legacy)).toEqual([]);
    expect(worktreeRows(run)).toEqual([
      ["Branch", "⑂ taube/parser-branch from a1b2c3d (main)"],
      ["Changes", "3 files +24 −6 · 1 commit · 2 uncommitted"],
      ["", "Started with uncommitted changes"],
    ]);
    expect(worktreeRows({ ...run, status: "completed" })[0][1]).toEndWith(
      " · not merged",
    );
    const removed = {
      exists: false,
      merged: null,
      commits: null,
      files: null,
      added: null,
      removed: null,
      uncommitted: null,
    };
    const detached = {
      ...worktree,
      baseRef: null,
      dirtyAtStart: false,
      changes: removed,
    };
    expect(worktreeRows({ ...run, worktree: detached })).toEqual([
      ["Branch", "⑂ taube/parser-branch from a1b2c3d · removed"],
      ["Changes", "— files — — · — commits · — uncommitted"],
    ]);
    expect(changesText(null)).toBe("—");
    expect(changesText({ ...changes, commits: 2, uncommitted: 0 })).toBe(
      "3 files +24 −6 · 2 commits · clean",
    );
  });
});

test("Target cwd, stacked Worktree details and the ASCII marker follow the layout", () => {
  withEnv("LC_ALL", "C.UTF-8", () => {
    const ui = createDashboard();
    const sessions = [run, legacy];
    const list = frame(ui, sessions);
    expect(list).toMatch(/DISPATCHER +STARTED +DURATION +TARGET CWD/);
    expect(list).toContain("⑂ fix-parser");
    expect(list).toContain("/work/catalog");
    expect(list).not.toContain("parser-branch");
    ui.key("right");
    const wide = frame(ui, sessions);
    expect(wide).toMatch(
      /Target cwd +\/work\/catalog\/\.worktrees\/fix-parser +│\n[^\n]*\n[^\n]*Worktree +│\n[^\n]*Branch +⑂ taube\/parser-branch from a1b2c3d \(main\)/,
    );
    expect(wide).toContain("y copy path");
    expect(wide).toContain("3 files +24 −6 · 1 commit · 2 uncommitted");
    const narrow = frame(ui, sessions, 40);
    expect(narrow).toMatch(
      /Directories[\s\S]*Worktree[\s\S]*Branch[\s\S]*Changes/,
    );
    expect(
      narrow.split("\n").every((line) => Bun.stringWidth(line) === 40),
    ).toBe(true);
    withEnv("LC_ALL", "POSIX", () => {
      expect(frame(ui, sessions)).toContain("wt: taube/parser-branch");
      ui.key("left");
      expect(frame(ui, sessions)).toContain("wt: fix-parser");
    });
  });
});

test("search matches the worktree name and branch, and the filter spans statuses", () => {
  const ui = createDashboard();
  const sessions = [
    run,
    { ...run, id: "sample-completed", status: "completed" },
    legacy,
  ];
  frame(ui, sessions);
  for (const query of ["FIX-PARSER", "TAUBE/PARSER-BRANCH"]) {
    ui.key("/");
    ui.key(`text:${query}`);
    expect(frame(ui, sessions)).toContain("2/3 visible");
    ui.key("escape");
  }
  for (let i = 0; i < 6; i++) ui.key("f");
  const filtered = frame(ui, sessions);
  expect(filtered).toContain("Status worktree");
  expect(filtered).toContain("2/3 visible");
  expect(filtered).toMatch(/Active sessions[\s\S]*Finished sessions/);
  expect(filtered).not.toContain("codex");
});

test("optional records render muted sample errors, unknown counts and session modes", () => {
  const old = projectSession(active, { cwd: run.cwd });
  expect(old).toEqual({ ...active, cwd: run.cwd });
  const ui = createDashboard();
  frame(ui, [old]);
  ui.key("right");
  expect(frame(ui, [old])).not.toMatch(/Worktree|Session mode|copy path/);
  const current = projectSession(active, {
    worktree: {
      ...worktree,
      changes: null,
      changesError: "Sample unavailable",
    },
    sessionMode: { requested: "review", applied: "safe-fallback" },
  });
  expect(current.worktree?.changesSeq).toBe(1);
  expect(current.worktree?.rootSessionId).toBe(active.id);
  const shown = frame(ui, [current]);
  expect(shown).toMatch(/Changes +—/);
  expect(shown).toMatch(
    /Session mode +Requested review · Applied safe-fallback/,
  );
  withEnv("NO_COLOR", undefined, () => {
    expect(ui.render([current], "Live", 124, 54, 0)).toContain(
      "\x1b[2mSample unavailable\x1b[0m",
    );
  });
  const unknown = projectSession(active, {
    sessionMode: { requested: null, applied: null },
  });
  expect(frame(ui, [unknown])).toMatch(/Session mode +Requested — · Applied —/);
});

const pinnedOid = "a".repeat(40);
const headOid = "b".repeat(40);
const delivery = {
  mode: "push",
  status: "pending",
  ref: "refs/heads/taube/parser-branch",
  oid: null,
  headOid: null,
  errorCode: null,
  uncommitted: null,
  updatedAt: "2026-01-02T03:04:05.000Z",
  partial: false,
} satisfies RepositoryWatchFields["delivery"];

test("the public watch fields project to a separate Monitor worktree", () => {
  expectTypeOf<RepositoryWatchFields["repository"]>().toHaveProperty("url");
  expectTypeOf<NonNullable<MonitorWorktree["repository"]>>().not.toHaveProperty(
    "url",
  );
  expectTypeOf<NonNullable<MonitorWorktree["delivery"]>>().not.toHaveProperty(
    "binding",
  );
  expectTypeOf<MonitorWorktree>().not.toHaveProperty("notes");
  expectTypeOf<MonitorWorktree>().not.toHaveProperty("pushCheck");

  const repository = {
    id: "sample-catalog",
    source: "url",
    url: "https://private.example/catalog.git",
    sourceDirty: false,
  } satisfies RepositoryWatchFields["repository"];
  const session = projectSession(active, {
    worktree: {
      ...worktree,
      repository,
      delivery: {
        ...delivery,
        oid: pinnedOid,
        binding: "sample-private-binding",
      },
      notes: ["sample-private-note"],
      pushCheck: "dry_run_passed",
    },
  });
  expect(session.worktree?.repository).toEqual({
    id: repository.id,
    source: repository.source,
    sourceDirty: false,
  });
  expect(session.worktree?.delivery?.oid).toBe(pinnedOid);
  expect(session.worktree?.delivery).not.toHaveProperty("binding");
  expect(session.worktree).not.toHaveProperty("notes");
  expect(session.worktree).not.toHaveProperty("pushCheck");
});

test("open session details follow repository delivery on the watch stream", async () => {
  const tree = {
    ...worktree,
    repository: {
      id: "sample-catalog",
      source: "url",
      url: "https://sample-user:sample-secret@private.example/catalog.git",
    },
  };
  const events = [
    { type: "snapshot", sessions: [{ ...active, worktree }] },
    { type: "status", session: { ...active, worktree: { ...tree, delivery } } },
    {
      type: "status",
      session: {
        ...active,
        status: "completed",
        worktree: {
          ...tree,
          delivery: {
            ...delivery,
            status: "pushed",
            oid: pinnedOid,
            uncommitted: 0,
          },
        },
      },
    },
    {
      type: "status",
      session: {
        ...active,
        status: "completed",
        worktree: {
          ...tree,
          delivery: {
            ...delivery,
            status: "failed",
            oid: pinnedOid,
            headOid,
            partial: true,
            uncommitted: 2,
            errorCode: "repo_push_rejected",
            binding: "sample-private-binding",
          },
        },
        failure: {
          code: "repo_push_rejected",
          fix: { argv: ["git", "push", tree.repository.url], runOn: "host" },
        },
      },
    },
  ];
  const frames: string[] = [];
  const sessions = new Map<string, MonitorSession>();
  const ui = createDashboard();
  async function* lines() {
    for (const event of events) yield Buffer.from(`${JSON.stringify(event)}\n`);
  }
  for await (const event of readEvents(lines(), projectSession)) {
    applyEvent(sessions, event);
    const current = [...sessions.values()];
    if (event.type === "snapshot") {
      frame(ui, current);
      ui.key("right");
    }
    frames.push(frame(ui, current));
  }
  const [old, pending, pushed, failed] = frames;
  expect(old).toMatch(/Worktree[\s\S]*Changes/);
  expect(old).not.toContain("Repository delivery");
  expect(pending).toContain("URL · sample-catalog");
  expect(pending).toMatch(/Delivery +pending \(push\)/);
  expect(pending).not.toContain("Pinned OID");
  expect(pushed).toMatch(/Delivery +pushed \(push\)/);
  expect(pushed).toContain(pinnedOid);
  expect(pushed).toMatch(/Uncommitted +0/);
  expect(failed).toMatch(/Status +completed/);
  expect(failed).toMatch(/Delivery +failed \(push\)/);
  expect(failed).toMatch(/Result +Partial/);
  expect(failed).toMatch(/Result ref +refs\/heads\/taube\/parser-branch/);
  expect(failed).toContain(pinnedOid);
  expect(failed).toContain(headOid);
  expect(failed).toMatch(/Delivery error +repo_push_rejected/);
  expect(failed).not.toContain("Dispatch error");
  expect(
    [...frames, JSON.stringify([...sessions.values()])].join("\n"),
  ).not.toMatch(/private\.example|sample-secret|sample-private-binding|"fix"/);
});

test("incomplete and future repository fields preserve normal details", () => {
  const session = projectSession(active, {
    worktree: {
      ...worktree,
      repository: { source: "local", sourceDirty: true },
      delivery: {
        status: "archived",
        mode: "future",
        ref: "ssh://private.example/repo",
      },
    },
    failure: { code: "repo_result_pin_failed", fix: null },
  });
  const ui = createDashboard();
  frame(ui, [session]);
  ui.key("right");
  const output = frame(ui, [session], 40);
  expect(output).toMatch(/Branch[\s\S]*Changes/);
  expect(output).toContain("local · dirty source");
  expect(output).toContain("archived (future)");
  expect(output).toMatch(/Dispatch error[^\n]*\n│ repo_result_pin_failed/);
  expect(output).not.toMatch(/private\.example|Result ref|Pinned OID/);
  expect(output.split("\n").every((line) => Bun.stringWidth(line) === 40)).toBe(
    true,
  );

  const preflight = projectSession(legacy, {
    failure: { code: "repo_url_has_credentials", fix: null },
  });
  expect(frame(ui, [{ ...preflight, id: active.id }])).toContain(
    "repo_url_has_credentials",
  );
});

test("demo watch samples update open details while the list display stays stable", async () => {
  const abort = new AbortController();
  const events = readEvents(sampleEvents(abort.signal), projectSession, {
    unknownTypes: "skip",
  });
  const sessions = new Map<string, MonitorSession>();
  const ui = createDashboard();
  const list = createDashboard();
  try {
    const { value: first } = await events.next();
    expect(first?.type).toBe("snapshot");
    if (first?.type !== "snapshot") throw new Error("Missing demo snapshot");
    applyEvent(sessions, first);
    const initial = [...sessions.values()];
    const initialList = frame(list, initial);
    frame(ui, initial);
    // The demo lists the running group and its four members first.
    for (let row = 0; row < 5; row++) ui.key("down");
    ui.key("right");
    const running = frame(ui, initial);
    expect(running).toMatch(/Status +running/);
    expect(running).toContain("3 files +24 −6 · 1 commit · 2 uncommitted");
    const previous = initial.find(
      (s) => s.status === "completed" && s.worktree?.changes?.merged === false,
    );
    const removed = initial.find((s) => s.worktree?.changes?.exists === false);
    expect(previous?.status).toBe("completed");
    expect(removed?.status).toBe("completed");
    const { value: update } = await events.next();
    if (update?.type !== "status") throw new Error("Missing demo update");
    expect(update.session.status).toBe("running");
    expect(update.session.worktree?.changesSeq).toBe(2);
    applyEvent(sessions, update);
    const next = [...sessions.values()];
    expect(frame(ui, next)).toContain("4 files +30 −6 · 2 commits · clean");
    expect(frame(list, next)).toBe(initialList);
  } finally {
    abort.abort();
    await events.return(undefined);
  }
});

function press(
  ui: ReturnType<typeof createDashboard>,
  bindings: Keybindings,
  key: string,
) {
  const action = monitorKey(key, {}, false, bindings);
  if (action) ui.key(action);
}

test.each([...presetNames])("%s filter actions are list-only", (preset) => {
  const options = resolveMonitorConfig({ preset });
  const { bindings } = options;
  const filters = {
    statusFilter: "Status running",
    harnessFilter: "Harness claude",
    dispatcherFilter: "Dispatcher local",
    callerFilter: "Caller claude:sample",
  } as const;
  const sessions: MonitorSession[] = [
    { ...run, caller: { host: "claude", conversationId: "sample" } },
    legacy,
  ];
  for (const action of Object.keys(filters) as (keyof typeof filters)[]) {
    const ui = createDashboard(options);
    const key = bindings.byAction[action][0];
    const clear = bindings.byAction.clearFilters[0];
    frame(ui, sessions);
    press(ui, bindings, key);
    expect(frame(ui, sessions)).toContain(filters[action]);
    ui.key("right");
    const before = frame(ui, sessions);
    press(ui, bindings, key);
    press(ui, bindings, clear);
    expect(frame(ui, sessions)).toBe(before);
    if (preset === "vim") press(ui, bindings, "h");
    else ui.key("left");
    expect(frame(ui, sessions)).toContain("1/2 visible");
    press(ui, bindings, clear);
    expect(frame(ui, sessions)).not.toContain("visible");
  }
});

test.each([...presetNames])(
  "%s copies the exact worktree path only from details",
  (preset) => {
    const options = resolveMonitorConfig({ preset });
    expect(options.bindings.byAction.copyPath).toEqual(["y"]);
    const customized = resolveMonitorConfig({
      preset,
      bindings: { copyPath: "Y" },
    });
    const output: string[] = [];
    const ui = createDashboard(customized, (sequence) => output.push(sequence));
    const path = "/work/catalog/.worktrees/édition ";
    const sessions = [{ ...run, worktree: { ...worktree, path } }, legacy];
    frame(ui, sessions);
    press(ui, customized.bindings, "Y");
    ui.key("right");
    press(ui, customized.bindings, "y");
    expect(output).toEqual([]);
    press(ui, customized.bindings, "Y");
    expect(output).toEqual([
      `\x1b]52;c;${Buffer.from(path).toString("base64")}\x07`,
    ]);
    ui.key("nextsession");
    press(ui, customized.bindings, "Y");
    expect(output).toHaveLength(1);
    ui.key("?");
    expect(frame(ui, sessions)).toMatch(/Y +Copy worktree path/);
  },
);

test.each([...presetNames])(
  "%s lets an existing y binding win in config, help and settings",
  (preset) => {
    const draft = { preset, bindings: { help: "y" } };
    const options = resolveMonitorConfig(draft);
    expect(options.bindings.byAction.copyPath).toEqual([]);
    const ui = createDashboard(options);
    press(ui, options.bindings, "y");
    expect(frame(ui, [run])).toMatch(/Unbound +Copy worktree path/);
    const editor = createSettingsEditor(draft);
    editor.key("Tab");
    editor.key("Tab");
    expect(Bun.stripANSI(editor.render(72, 50))).toMatch(
      /Copy path +\(no keys\)/,
    );
    for (const action of Object.keys(commands)) {
      if (action === "copyPath") break;
      editor.key("Down");
    }
    editor.key("Enter");
    editor.key("Enter");
    editor.key("Y");
    expect(editor.key("Ctrl+s")).toBe("save");
    const saved = resolveMonitorConfig(editor.draft());
    expect(saved.bindings.byAction.copyPath).toEqual(["Y"]);
    expect(saved.bindings.byAction.help).toEqual(["y"]);
  },
);
