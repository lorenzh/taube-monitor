import { expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createDashboard } from "../src/dashboard.ts";
import { monitorKey } from "../src/monitor.ts";
import {
  type DashboardOptions,
  defaultBindings,
  keyId,
  loadSettingsDocument,
  readMonitorConfig,
  resolveMonitorConfig,
  type SettingsDraft,
} from "../src/monitor-config.ts";
import { createMonitorInput } from "../src/monitor-input.ts";
import type { MonitorSession } from "../src/state/session.ts";

test.each([
  [
    "default",
    "\x1b[Ak\x1b[Bj\x1b[C\x1b[D\x1b[5~\x1b[6~\x1b[H\x1b[F",
    [
      "up",
      "up",
      "down",
      "down",
      "right",
      "left",
      "pageup",
      "pagedown",
      "home",
      "end",
    ],
  ],
  [
    "vim",
    "kjlh\x15\x04gGH",
    ["up", "down", "right", "left", "pageup", "pagedown", "home", "end", "h"],
  ],
  [
    "emacs",
    "\x10\x0e\x06\x02\x1bv\x16\x1ba\x1be\x13",
    ["up", "down", "right", "left", "pageup", "pagedown", "home", "end", "/"],
  ],
] as const)(
  "%s preset maps terminal bytes to dashboard actions",
  (preset, sequence, expected) => {
    const { bindings } = resolveMonitorConfig({ preset });
    const actions: string[] = [];
    const input = createMonitorInput(
      (text, key) => {
        const action = monitorKey(text, key, false, bindings);
        if (action) actions.push(action);
      },
      () => {},
    );
    try {
      for (const byte of Buffer.from(`${sequence}p\t`))
        input.write(Buffer.of(byte));
      expect(actions).toEqual([...expected, "p", "tab"]);
    } finally {
      input.close();
    }
  },
);

test("replaces an action's keys and keeps the configured column order across a CLI preset change", () => {
  const value = {
    preset: "vim",
    bindings: { help: ["F", "Alt+H"], quit: "x" },
    columns: ["destination", "flight", "status"],
  };
  const { bindings, columns } = resolveMonitorConfig(value, "emacs");
  expect(columns).toEqual(["directory", "alias", "status"]);
  expect(bindings.byAction.help).toEqual(["F", "Alt+h"]);
  expect(bindings.byAction.moveDown).toEqual(["Ctrl+n", "Down"]);
  expect(bindings.byKey.get("?")).toBeUndefined();
  expect(bindings.byKey.get("q")).toBeUndefined();
  expect(bindings.byKey.get("F")).toBe("?");
  expect(bindings.byKey.get("f")).toBe("f");
  expect(bindings.byKey.get("x")).toBe("quit");
  expect(resolveMonitorConfig({}).columns).toBeUndefined();
});

test.each([
  [{ statusFilter: "p" }, "P", "Tab"],
  [{ help: "tab" }, "p", "n"],
  [{ nextPrompt: "p" }, "P", "p"],
  [{ togglePrompt: "Tab" }, "Tab", "n"],
] as const)(
  "only the occupied implicit prompt key yields %#",
  (bindings, toggle, next) => {
    const { byAction } = resolveMonitorConfig({ bindings }).bindings;
    expect(byAction.togglePrompt).toEqual([toggle]);
    expect(byAction.nextPrompt).toEqual([next]);
  },
);

test("resolves every legacy column alias without changing its position", () => {
  expect(
    resolveMonitorConfig({
      columns: [
        "departure",
        "arrival",
        "duration",
        "flight",
        "origin",
        "aircraft",
        "status",
        "destination",
      ],
    }).columns,
  ).toEqual([
    "started",
    "finished",
    "duration",
    "alias",
    "dispatcher",
    "harness",
    "status",
    "directory",
  ]);
});

test.each([
  [null, /JSON object/],
  [{ mouseEnabled: "false" }, /must be a boolean/],
  [{ preset: "unknown" }, /Unknown keyboard preset/],
  [{ bindings: [] }, /bindings must be an object/],
  [{ bindings: { fake: "x" } }, /unknown action/],
  [{ bindings: { quit: [] } }, /Unusable/],
  [{ bindings: { quit: "Ctrl+c" } }, /Unusable/],
  [{ bindings: { quit: "Ctrl+M" } }, /Unusable/],
  [{ bindings: { quit: "Escape" } }, /Unusable/],
  [{ bindings: { quit: "\x1b[31m" } }, /Unusable/],
  [{ bindings: { quit: "jj" } }, /Unusable/],
  [{ bindings: { quit: "up" } }, /Duplicate.*Up/],
  [{ bindings: { quit: ["Ctrl+x", "CTRL+X"] } }, /Duplicate.*Ctrl\+x/],
  [{ bindings: { quit: "return" } }, /Duplicate.*Enter/],
  [{ bindings: { pageUp: "p", togglePrompt: "p" } }, /Duplicate.*"p"/],
  [{ bindings: { help: "tab", nextPrompt: "Tab" } }, /Duplicate.*Tab/],
  [{ bindings: { togglePrompt: "Up" } }, /Duplicate.*Up/],
  [{ bindings: { nextPrompt: [] } }, /Unusable/],
  [{ columns: "flight" }, /nonempty array/],
  [{ columns: [] }, /nonempty array/],
  [{ columns: ["flight", "flight"] }, /duplicate column/],
  [{ columns: ["flight", "alias"] }, /duplicate column/],
  [{ columns: ["directory", "destination"] }, /duplicate column/],
  [{ columns: ["flight", {}] }, /unknown column/],
  [{ columns: ["unknown"] }, /unknown column/],
] as const)("rejects an invalid monitor config %#", (value, error) => {
  expect(() => resolveMonitorConfig(value)).toThrow(error);
});

test("updates help and footers while mouse and Unicode search keep working", () => {
  const options = resolveMonitorConfig({
    preset: "emacs",
    bindings: {
      help: ["F", "Alt+H"],
      moveDown: "n",
      openDetails: "o",
      back: "b",
      pageUp: "p",
      pageDown: "v",
      firstLine: "[",
      lastLine: "]",
      search: "s",
      transcriptMode: "t",
      quit: "x",
    },
  });
  const dashboard = createDashboard(options);
  const sessions: MonitorSession[] = [
    { id: "demo-01", target: "test", status: "running" },
    {
      id: "demo-02",
      acpSessionId: "acp-02",
      target: "test",
      status: "running",
    },
  ];
  const draw = (width = 120) =>
    Bun.stripANSI(dashboard.render(sessions, "Demo", width, 28, 0));
  const send = (text: string | undefined, key = {}) => {
    const action = monitorKey(
      text,
      key,
      dashboard.isSearching(),
      options.bindings,
    );
    if (action && action !== "interrupt") dashboard.key(action);
    return action;
  };

  const board = draw();
  const footer = board.split("\n").at(-1);
  expect(footer).toContain("Ctrl+p/n move");
  expect(footer).toContain("o details");
  expect(footer).toContain("x quit");
  expect(footer).not.toContain("? help");
  expect(draw(12).split("\n").at(-1)).toContain("F help");
  expect(send("?")).toBeUndefined();
  send("]");
  expect(draw()).toMatch(/› acp-02/);
  send("[");
  expect(draw()).not.toMatch(/› acp-02/);
  expect(send(undefined, { name: "pagedown" })).toBeUndefined();
  send("v");
  expect(draw()).toMatch(/› acp-02/);
  send("p");
  expect(draw()).not.toMatch(/› acp-02/);
  send("F");
  expect(draw(90)).toMatch(/│ \] +Jump to last list row or last line/);
  expect(draw(90)).toMatch(/│ b +Return to the previous view/);
  expect(draw(90)).toContain("p/v page");
  send("v");
  // The Monitor group starts just past the second page.
  send("n");
  send("n");
  expect(draw(90)).toMatch(/│ F \/ Alt\+h +Toggle keyboard help/);
  // Scroll past the Details group to the last help line.
  send("n");
  send("n");
  send("n");
  send("n");
  expect(draw(90)).toMatch(/│ Ctrl\+C +Quit anytime/);
  send(undefined, { meta: true, name: "h" });
  expect(dashboard.isHelping()).toBe(false);
  send("F");
  send("b");
  expect(dashboard.isHelping()).toBe(false);

  const row =
    draw()
      .split("\n")
      .findIndex((line) => line.includes("acp-02")) + 1;
  expect(row).toBeGreaterThan(0);
  dashboard.mouse({ kind: "click", x: 3, y: row });
  expect(dashboard.inspectedSessionId()).toBe("demo-02");
  expect(draw().split("\n").at(-1)).toContain("t mode");
  dashboard.mouse({ kind: "click", x: 1, y: 28 });
  expect(dashboard.inspectedSessionId()).toBeUndefined();
  dashboard.mouse({ kind: "wheelUp", x: 3, y: row });
  send("o");
  expect(dashboard.inspectedSessionId()).toBe("demo-01");

  send("s");
  expect(send("x")).toBe("text:x");
  send("é");
  send("🛩");
  expect(draw()).toContain("Search xé🛩▏");
  expect(send("\x03", { name: "c", ctrl: true })).toBe("interrupt");
  send(undefined, { name: "escape", meta: true });
  expect(dashboard.inspectedSessionId()).toBe("demo-01");
  for (const width of [1, 4, 12, 24]) {
    expect(draw(width).split("\n")).toHaveLength(28);
    expect(
      draw(width)
        .split("\n")
        .every((line) => Bun.stringWidth(line) === width),
    ).toBe(true);
  }
});

test("loads optional config from home and XDG and diagnoses errors before requiring a terminal", () => {
  const home = mkdtempSync(join(tmpdir(), "flugbuch-config-"));
  const homeConfig = join(home, ".config/flugbuch");
  const xdg = join(home, "xdg");
  const xdgConfig = join(xdg, "taube-monitor");
  const xdgLegacy = join(xdg, "flugbuch");
  const taube = join(home, "shared");
  const runWithHome = (taubeHome: string, xdgHome: string, ...args: string[]) =>
    Bun.spawnSync([process.execPath, "src/cli.ts", "--monitor", ...args], {
      cwd: `${import.meta.dir}/..`,
      env: {
        ...process.env,
        HOME: home,
        LOSOFT_TAUBE_HOME: "",
        LOSOFT_TABE_HOME: taubeHome,
        XDG_CONFIG_HOME: xdgHome,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  const run = (xdgHome: string, ...args: string[]) =>
    runWithHome(taube, xdgHome, ...args);

  try {
    mkdirSync(homeConfig, { recursive: true });
    mkdirSync(xdgConfig, { recursive: true });
    mkdirSync(xdgLegacy, { recursive: true });
    writeFileSync(join(xdgLegacy, "config.json"), '{"preset":"vim"}');
    const noTerminal = "Monitor requires a terminal on stdin and stdout.";
    expect(run("", "--demo", "--preset", "vim").stderr.toString()).toContain(
      noTerminal,
    );
    expect(
      run(xdg, "--preset", "emacs", "--dispatcher", "demo").stderr.toString(),
    ).toContain(noTerminal);
    const unknown = run(xdg, "--demo", "--preset", "synthetic-private");
    expect(unknown.stderr.toString()).toContain("Unknown keyboard preset");
    expect(unknown.stderr.toString()).not.toContain("synthetic-private");

    writeFileSync(
      join(homeConfig, "config.json"),
      '{"preset":"synthetic-private"}',
    );
    expect(run("", "--demo").stderr.toString()).toContain(
      "Unknown keyboard preset",
    );
    expect(run(xdg, "--demo").stderr.toString()).toContain(noTerminal);
    expect(run("relative-path", "--demo").stderr.toString()).toContain(
      "Unknown keyboard preset",
    );
    const homeCurrent = join(home, ".config/taube-monitor");
    mkdirSync(homeCurrent);
    writeFileSync(join(homeCurrent, "config.json"), "{}");
    expect(run("", "--demo").stderr.toString()).toContain(noTerminal);
    expect(run("relative-path", "--demo").stderr.toString()).toContain(
      noTerminal,
    );

    const file = join(xdgConfig, "config.json");
    for (const [source, message] of [
      ['{"preset":"synthetic-private"', "Malformed JSON"],
      ['{"bindings":{"quit":"f"}}', "Duplicate keyboard binding"],
      ['{"bindings":{"quit":"Ctrl+c"}}', "Unusable keyboard binding"],
      ['{"columns":["synthetic-private"]}', "unknown column"],
    ]) {
      writeFileSync(file, source);
      const result = run(xdg, "--demo");
      expect(result.exitCode).toBe(1);
      expect(result.stdout.toString()).toBe("");
      expect(result.stderr.toString()).toContain(message);
      expect(result.stderr.toString()).not.toContain("synthetic-private");
      expect(result.stderr.toString()).not.toContain(home);
    }
    writeFileSync(file, '{"preset":"vim","columns":["flight","status"]}');
    expect(
      run(xdg, "--dispatcher", "demo", "--preset", "emacs").stderr.toString(),
    ).toContain(noTerminal);

    const defaultMonitor = join(home, ".taube", "monitor");
    const sharedMonitor = join(taube, "monitor");
    mkdirSync(defaultMonitor, { recursive: true });
    mkdirSync(sharedMonitor, { recursive: true });
    writeFileSync(join(defaultMonitor, "config.json"), "{");
    writeFileSync(join(sharedMonitor, "config.json"), "{}");
    expect(runWithHome("", xdg, "--demo").stderr.toString()).toContain(
      "Malformed JSON",
    );
    writeFileSync(file, "{");
    expect(run(xdg, "--demo").stderr.toString()).toContain(noTerminal);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

async function withSettingsDirectory(
  run: (base: string, directory: string, file: string) => Promise<void>,
) {
  const root = mkdtempSync(join(tmpdir(), "taube-monitor-settings-"));
  const base = join(root, "xdg");
  const taube = join(root, "shared");
  const directory = join(taube, "monitor");
  const env = { HOME: root, XDG_CONFIG_HOME: base, LOSOFT_TAUBE_HOME: taube };
  const previous = Object.keys(env).map(
    (key) => [key, process.env[key]] as const,
  );
  Object.assign(process.env, env);
  try {
    await run(base, directory, join(directory, "config.json"));
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
}

test("loads without creating directories and round-trips repeated saves", () =>
  withSettingsDirectory(async (base, directory, file) => {
    const document = await loadSettingsDocument();
    expect(document.draft).toEqual({ preset: "default" });
    expect(existsSync(base)).toBe(false);
    expect(existsSync(dirname(directory))).toBe(false);

    const first = await document.save({
      ...document.draft,
      bindings: { search: "s", help: ["F", "Alt+H"] },
      columns: ["directory", "session"],
    });
    expect(first.options.bindings?.byAction.help).toEqual(["F", "Alt+h"]);
    expect(first.options.bindings?.byKey.get("s")).toBe("/");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(directory).mode & 0o777).toBe(0o700);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      bindings: { search: "s", help: ["F", "Alt+H"] },
      columns: ["directory", "session"],
    });

    const second = await document.save({
      ...first.draft,
      columns: ["status", "started"],
    });
    expect((await loadSettingsDocument()).draft).toEqual(second.draft);
    expect<DashboardOptions>(await readMonitorConfig()).toEqual(second.options);
    expect(readdirSync(directory)).toEqual(["config.json"]);
  }));

test("loads the context column from monitor/config.json in configured order", () =>
  withSettingsDirectory(async (_base, directory, file) => {
    mkdirSync(directory, { recursive: true });
    writeFileSync(file, '{"columns":["session","context","status"]}');
    const columns: SettingsDraft["columns"] = ["session", "context", "status"];
    expect((await readMonitorConfig()).columns).toEqual(columns);
    expect((await loadSettingsDocument()).draft.columns).toEqual(columns);
  }));

test("loads old settings with the system format and persists a validated date/time choice", () =>
  withSettingsDirectory(async (_base, directory, file) => {
    mkdirSync(directory, { recursive: true });
    writeFileSync(file, '{"mouseEnabled":false}');
    const document = await loadSettingsDocument();
    expect(document.options.dateTimeFormat).toBe("system");
    const saved = await document.save({
      ...document.draft,
      dateTimeFormat: "en-GB",
    });
    expect(saved.options.dateTimeFormat).toBe("en-GB");
    expect((await loadSettingsDocument()).draft.dateTimeFormat).toBe("en-GB");
    expect<DashboardOptions>(await readMonitorConfig()).toEqual(saved.options);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      mouseEnabled: false,
      dateTimeFormat: "en-GB",
    });
    for (const invalid of ["zz-XX", "", null, 12])
      expect(() => resolveMonitorConfig({ dateTimeFormat: invalid })).toThrow(
        /dateTimeFormat/,
      );
    await document.save({ ...saved.draft, dateTimeFormat: "system" });
    expect((await readMonitorConfig()).dateTimeFormat).toBe("system");
  }));

test.each(["taube-monitor", "flugbuch"])(
  "migrates only on explicit save and preserves stored settings under a CLI preset (%s)",
  (legacyName) =>
    withSettingsDirectory(async (base, directory, file) => {
      const legacy = join(base, legacyName, "config.json");
      mkdirSync(join(base, legacyName), { recursive: true });
      const original =
        '{"preset":"vim","bindings":{"quit":"x"},"columns":["destination","flight","status"]}';
      writeFileSync(legacy, original);
      const columns: SettingsDraft["columns"] = [
        "directory",
        "alias",
        "status",
      ];
      const document = await loadSettingsDocument("emacs");
      expect(document.draft).toEqual({
        preset: "emacs",
        bindings: { quit: "x" },
        columns,
      });
      expect((await readMonitorConfig()).columns).toEqual(columns);
      expect(existsSync(directory)).toBe(false);
      await expect(
        document.save({ ...document.draft, bindings: { quit: "f" } }),
      ).rejects.toThrow(/Duplicate keyboard binding/);
      expect(existsSync(directory)).toBe(false);

      await document.save(document.draft);
      expect(readFileSync(legacy, "utf8")).toBe(original);
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
        preset: "vim",
        bindings: { quit: "x" },
        columns,
      });
      writeFileSync(legacy, "invalid JSON");
      expect((await readMonitorConfig()).columns).toEqual(columns);
      await document.save({ ...document.draft, columns: ["finished"] });
      expect((await loadSettingsDocument()).draft.columns).toEqual([
        "finished",
      ]);
    }),
);

test("rejects malformed, invalid, and unreadable new configs even with a valid legacy file", () =>
  withSettingsDirectory(async (base, directory, file) => {
    const legacyDirectory = join(base, "flugbuch");
    mkdirSync(legacyDirectory, { recursive: true });
    writeFileSync(join(legacyDirectory, "config.json"), '{"preset":"vim"}');
    mkdirSync(directory, { recursive: true });
    for (const [source, error] of [
      ["{", /Malformed JSON/],
      ['{"columns":["flight","alias"]}', /duplicate column/],
    ] as const) {
      writeFileSync(file, source);
      await expect(readMonitorConfig()).rejects.toThrow(error);
      await expect(loadSettingsDocument()).rejects.toThrow(error);
    }
    rmSync(file);
    symlinkSync(join(directory, "missing.json"), file);
    await expect(readMonitorConfig()).rejects.toThrow(/Unable to read/);
    await expect(loadSettingsDocument()).rejects.toThrow(/Unable to read/);
  }));

test.each(["taube-monitor", "flugbuch"])(
  "rejects a migration when the fallback changes after loading (%s)",
  (legacyName) =>
    withSettingsDirectory(async (base, _directory, file) => {
      const legacyDirectory = join(base, legacyName);
      const legacy = join(legacyDirectory, "config.json");
      const absent = await loadSettingsDocument();
      mkdirSync(legacyDirectory, { recursive: true });
      writeFileSync(legacy, '{"preset":"vim"}');
      const original = await loadSettingsDocument();
      writeFileSync(legacy, '{"preset":"emacs"}');
      const edited = await loadSettingsDocument();
      for (const [document, current] of [
        [original, '{"preset":"emacs"}'],
        [edited, undefined],
        [absent, '{"preset":"vim"}'],
      ] as const) {
        if (current === undefined) rmSync(legacy);
        else writeFileSync(legacy, current);
        await expect(document.save(document.draft)).rejects.toThrow(
          /changed outside the editor/,
        );
        expect(existsSync(file)).toBe(false);
      }
    }),
);

test("rejects a migration when a higher-priority fallback appears after loading", () =>
  withSettingsDirectory(async (base, _directory, file) => {
    const older = join(base, "flugbuch", "config.json");
    const newer = join(base, "taube-monitor", "config.json");
    mkdirSync(dirname(older), { recursive: true });
    mkdirSync(dirname(newer), { recursive: true });
    const original = '{"preset":"vim"}';
    writeFileSync(older, original);
    const document = await loadSettingsDocument();
    expect(document.draft.preset).toBe("vim");

    // Both paths initially resolve to the same snapshot.
    symlinkSync(older, newer);
    await expect(document.save(document.draft)).rejects.toThrow(
      /changed outside the editor/,
    );
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(older, "utf8")).toBe(original);
    expect(lstatSync(newer).isSymbolicLink()).toBe(true);

    rmSync(newer);
    writeFileSync(newer, '{"preset":"emacs"}');
    expect((await readMonitorConfig()).bindings.byAction.moveDown).toEqual([
      "Ctrl+n",
      "Down",
    ]);
    const preferred = await loadSettingsDocument();
    expect(preferred.draft.preset).toBe("emacs");
    writeFileSync(older, "{");
    await preferred.save(preferred.draft);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ preset: "emacs" });
    expect(readFileSync(older, "utf8")).toBe("{");
    expect(readFileSync(newer, "utf8")).toBe('{"preset":"emacs"}');
  }));

test.each([false, true])(
  "concurrent settings documents publish one save (current file exists: %s)",
  (hasCurrent) =>
    withSettingsDirectory(async (base, directory, file) => {
      const legacyDirectory = join(base, "flugbuch");
      const legacy = join(legacyDirectory, "config.json");
      mkdirSync(legacyDirectory, { recursive: true });
      const original = '{"preset":"vim","columns":["flight"]}';
      writeFileSync(legacy, original);
      if (hasCurrent) {
        mkdirSync(directory, { recursive: true });
        writeFileSync(file, original);
      }
      const [first, second] = await Promise.all([
        loadSettingsDocument(),
        loadSettingsDocument(),
      ]);
      const results = await Promise.allSettled([
        first.save({ ...first.draft, columns: ["started"] }),
        second.save({ ...second.draft, columns: ["finished"] }),
      ]);
      const winner = results.find((result) => result.status === "fulfilled");
      const failures = results.filter((result) => result.status === "rejected");
      expect(failures).toHaveLength(1);
      expect(failures[0]?.reason.message).toMatch(
        /changed outside the editor|already being saved/,
      );
      expect<SettingsDraft | undefined>(
        (await loadSettingsDocument()).draft,
      ).toEqual(winner?.value.draft);
      expect(readFileSync(legacy, "utf8")).toBe(original);
      expect(readdirSync(directory)).toEqual(["config.json"]);
    }),
);

test("legacy bindings survive a settings save and prompt remaps survive reload", () =>
  withSettingsDirectory(async (_base, directory, file) => {
    const legacy = { pageUp: "p", pageDown: ["tAb", "v"] };
    mkdirSync(directory, { recursive: true });
    writeFileSync(file, JSON.stringify({ bindings: legacy }));
    const document = await loadSettingsDocument();
    const saved = await document.save({
      ...document.draft,
      mouseEnabled: false,
    });
    expect(JSON.parse(readFileSync(file, "utf8")).bindings).toEqual(legacy);
    const reloaded = await loadSettingsDocument();
    expect(reloaded.options).toEqual(saved.options);
    expect(reloaded.options.bindings?.byAction.togglePrompt).toEqual(["P"]);
    expect(reloaded.options.bindings?.byAction.nextPrompt).toEqual(["n"]);
    expect(reloaded.options.bindings?.byKey.get("p")).toBe("pageup");
    expect(reloaded.options.bindings?.byKey.get("Tab")).toBe("pagedown");

    await reloaded.save({
      ...reloaded.draft,
      bindings: { ...legacy, togglePrompt: "x", nextPrompt: "z" },
    });
    const { byKey } = (await readMonitorConfig()).bindings;
    expect(byKey.get("x")).toBe("p");
    expect(byKey.get("z")).toBe("tab");
    expect(byKey.has("P")).toBe(false);
    expect(byKey.has("n")).toBe(false);
  }));

test("keeps the stored preset through CLI overlays until the editor changes it", () =>
  withSettingsDirectory(async (_base, directory, file) => {
    mkdirSync(directory, { recursive: true });
    writeFileSync(file, '{"preset":"vim","bindings":{"quit":"x"}}');
    const document = await loadSettingsDocument("emacs");
    expect(document.draft.preset).toBe("emacs");
    expect(document.options.bindings?.byAction.moveDown).toEqual([
      "Ctrl+n",
      "Down",
    ]);

    const first = await document.save({
      ...document.draft,
      columns: ["session"],
    });
    expect(first.draft.preset).toBe("emacs");
    expect((await loadSettingsDocument()).draft).toEqual({
      preset: "vim",
      bindings: { quit: "x" },
      columns: ["session"],
    });

    const second = await document.save({ ...first.draft, preset: "default" });
    expect(second.options.bindings?.byAction.moveDown).toEqual(["Down", "j"]);
    const third = await document.save({ ...second.draft, columns: ["status"] });
    expect((await loadSettingsDocument()).draft).toEqual(third.draft);
    expect((await loadSettingsDocument("emacs")).draft.preset).toBe("emacs");
  }));

test("rejects invalid drafts and leaves the previous config intact", () =>
  withSettingsDirectory(async (_base, directory, file) => {
    mkdirSync(directory, { recursive: true });
    const original = '{"preset":"vim"}';
    writeFileSync(file, original);
    const document = await loadSettingsDocument();
    for (const [draft, error] of [
      [{ preset: "hidden-invalid" }, /Unknown keyboard preset/],
      [{ bindings: { quit: "f" } }, /Duplicate keyboard binding/],
      [{ columns: ["flight", "flight"] }, /duplicate column/],
      [{ unknown: true }, /unknown property/],
    ] as const) {
      await expect(document.save(draft as SettingsDraft)).rejects.toThrow(
        error,
      );
      expect(readFileSync(file, "utf8")).toBe(original);
    }
    expect(readdirSync(directory)).toEqual(["config.json"]);
  }));

test("validates changed bindings under the stored and active presets", () =>
  withSettingsDirectory(async (_base, directory, file) => {
    mkdirSync(directory, { recursive: true });
    writeFileSync(file, '{"preset":"vim"}');
    const document = await loadSettingsDocument("emacs");
    await expect(
      document.save({ ...document.draft, bindings: { quit: "g" } }),
    ).rejects.toThrow(/Duplicate keyboard binding/);
    expect(readFileSync(file, "utf8")).toBe('{"preset":"vim"}');

    writeFileSync(file, '{"preset":"vim","bindings":{"quit":"g"}}');
    const overlay = await loadSettingsDocument("emacs");
    const saved = await overlay.save({
      ...overlay.draft,
      columns: ["session"],
    });
    expect(saved.options.bindings?.byKey.get("g")).toBe("quit");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      preset: "vim",
      bindings: { quit: "g" },
      columns: ["session"],
    });
  }));

test("rejects config edits, deletion, and creation since the document loaded", () =>
  withSettingsDirectory(async (_base, directory, file) => {
    const missing = await loadSettingsDocument();
    mkdirSync(directory, { recursive: true });
    writeFileSync(file, '{"preset":"vim"}');
    const existing = await loadSettingsDocument();
    const external = '{"preset":"emacs"}';
    writeFileSync(file, external);
    for (const document of [missing, existing]) {
      await expect(document.save(document.draft)).rejects.toThrow(
        /changed outside the editor/,
      );
      expect(readFileSync(file, "utf8")).toBe(external);
    }
    expect(readdirSync(directory)).toEqual(["config.json"]);
    rmSync(file);
    await expect(existing.save(existing.draft)).rejects.toThrow(
      /changed outside the editor/,
    );
    expect(readdirSync(directory)).toEqual([]);
  }));

test("a failed directory setup reports a safe error and can be retried", () =>
  withSettingsDirectory(async (_base, directory) => {
    const document = await loadSettingsDocument();
    mkdirSync(dirname(directory));
    writeFileSync(directory, "existing data");
    await expect(document.save(document.draft)).rejects.toThrow(
      /^Unable to save monitor config\.json\.$/,
    );
    expect(readFileSync(directory, "utf8")).toBe("existing data");
    rmSync(directory);
    expect((await document.save(document.draft)).draft).toEqual(document.draft);
  }));

test.skipIf(process.getuid?.() === 0)(
  "a failed file write preserves the previous config and can be retried",
  () =>
    withSettingsDirectory(async (_base, directory, file) => {
      mkdirSync(directory, { recursive: true });
      const original = '{"preset":"vim"}';
      writeFileSync(file, original);
      const document = await loadSettingsDocument();
      chmodSync(directory, 0o500);
      try {
        await expect(document.save({ preset: "emacs" })).rejects.toThrow(
          /^Unable to save monitor config\.json\.$/,
        );
        expect(readFileSync(file, "utf8")).toBe(original);
        expect(readdirSync(directory)).toEqual(["config.json"]);
      } finally {
        chmodSync(directory, 0o700);
      }
      expect((await document.save({ preset: "emacs" })).draft.preset).toBe(
        "emacs",
      );
    }),
);

test("saving a linked config updates the target and preserves its link and permissions", () =>
  withSettingsDirectory(async (_base, directory, file) => {
    mkdirSync(directory, { recursive: true });
    const target = join(directory, "original.json");
    writeFileSync(target, '{"preset":"vim"}');
    symlinkSync(target, file);
    const document = await loadSettingsDocument();
    expect(document.draft.preset).toBe("vim");
    const previousMode = statSync(target).mode;
    await document.save({ preset: "emacs" });
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
    expect(statSync(target).mode).toBe(previousMode);
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({
      preset: "emacs",
    });
  }));

test.each(["taube-monitor", "flugbuch"])(
  "rejects a save through a new config symlink to the legacy file (%s)",
  (legacyName) =>
    withSettingsDirectory(async (base, directory, file) => {
      const legacyDirectory = join(base, legacyName);
      const legacy = join(legacyDirectory, "config.json");
      mkdirSync(legacyDirectory, { recursive: true });
      mkdirSync(directory, { recursive: true });
      const original = '{"preset":"vim","columns":["flight"]}';
      writeFileSync(legacy, original);
      symlinkSync(legacy, file);

      const document = await loadSettingsDocument();
      expect(document.draft.columns).toEqual(["alias"]);
      await expect(document.save(document.draft)).rejects.toThrow(
        /share a path/,
      );
      expect(readFileSync(legacy, "utf8")).toBe(original);
      expect(readdirSync(directory)).toEqual(["config.json"]);
    }),
);

test.each(["taube-monitor", "flugbuch"])(
  "rejects a first save through a directory symlink into %s",
  (legacyName) =>
    withSettingsDirectory(async (base, directory, file) => {
      const legacyDirectory = join(base, legacyName);
      mkdirSync(legacyDirectory, { recursive: true });
      mkdirSync(dirname(directory), { recursive: true });
      symlinkSync(legacyDirectory, directory, "dir");
      const document = await loadSettingsDocument();
      await expect(document.save(document.draft)).rejects.toThrow(
        /share a path/,
      );
      expect(existsSync(file)).toBe(false);
      expect(readdirSync(legacyDirectory)).toEqual([]);
    }),
);

test("settings open from their footer and reconfigure the active dashboard in place", () => {
  const ui = createDashboard();
  const data: MonitorSession[] = [
    { id: "session-A", target: "test", status: "running" },
    {
      id: "session-B",
      acpSessionId: "acp-B",
      target: "test",
      status: "completed",
    },
  ];
  const render = () => Bun.stripANSI(ui.render(data, "demo", 120, 25, 0));
  const board = render();
  const footer = board.split("\n").at(-1) ?? "";
  const col = footer.indexOf("F2 settings") + 1;
  expect(col).toBeGreaterThan(1);
  expect(ui.mouse({ kind: "click", x: col, y: 25 })).toBe("settings");
  ui.key("/");
  ui.key("text:session-B");
  ui.key("enter");
  ui.key("right");
  render();
  expect(ui.inspectedSessionId()).toBe("session-B");
  ui.configure(
    resolveMonitorConfig({
      preset: "vim",
      bindings: { transcriptMode: "v" },
      columns: ["directory", "session"],
    }),
  );
  expect(ui.inspectedSessionId()).toBe("session-B");
  expect(render()).toContain("v mode");
  ui.key("left");
  const after = render();
  expect(after).toContain("acp-B");
  expect(after).not.toContain("session-A");
  expect(after).toMatch(/TARGET CWD +ACP SESSION/);
  expect(after).not.toContain("HARNESS");
});

test("binds Shift with navigation keys and falls back to the plain key", () => {
  const key = { shift: true, ctrl: false, meta: false };
  const shifted = (name: string) => keyId(undefined, { ...key, name });
  expect(shifted("end")).toBe("Shift+End");
  expect(shifted("down")).toBe("Shift+Down");
  expect(shifted("tab")).toBe("Shift+Tab");
  expect(shifted("return")).toBeUndefined();
  const action = (name: string, bindings = defaultBindings) =>
    monitorKey(undefined, { ...key, name }, false, bindings);
  // Shift+Up and Shift+Down jump to the top and end by default. Unbound Shift keys act plain.
  expect(action("down")).toBe("end");
  expect(action("up")).toBe("home");
  expect(action("end")).toBe("end");
  expect(action("pagedown")).toBe("pagedown");
  expect(action("tab")).toBe("previoustab");
  const custom = resolveMonitorConfig({
    bindings: { lastLine: "End", firstLine: ["shift+up", "Home"] },
  }).bindings;
  expect(custom?.byAction.firstLine).toEqual(["Shift+Up", "Home"]);
  expect(action("up", custom)).toBe("home");
  expect(action("down", custom)).toBe("down");
});
