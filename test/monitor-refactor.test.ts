import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { InvalidEventError, readEvents } from "../src/events.ts";
import { formatJsonFences } from "../src/json-presentation.ts";
import { keyId, loadSettingsDocument } from "../src/monitor-config.ts";
import { resolveTaube } from "../src/taube/resolve.ts";

test("reports a projection failure at its physical line after skipped records", async () => {
  const input = Readable.from([
    Buffer.from('\n{"type":"heartbeat"}\r\n{"type":"status","session":'),
    Buffer.from('{"id":"sample","target":"test","status":"running"}}'),
  ]);
  const events = readEvents(
    input,
    () => {
      throw new Error("projector diagnostic");
    },
    { unknownTypes: "skip" },
  );
  await expect(events.next()).rejects.toThrow(new InvalidEventError(3));
});

test("keeps fence indentation and CRLF while preserving nested JSON tokens", () => {
  const text =
    '  ~~~~JSON\r\n{"count":9007199254740993,"paths":["a","b"]}\r\n  ~~~~\r\n';
  expect(formatJsonFences(text)).toBe(
    '  ~~~~JSON\r\n  {\r\n    "count": 9007199254740993,\r\n    "paths": [\r\n      "a",\r\n      "b"\r\n    ]\r\n  }\r\n  ~~~~\r\n',
  );
  expect(formatJsonFences(text.replace("  ~~~~\r\n", "  ~~~\r\n"))).toBe(
    text.replace("  ~~~~\r\n", "  ~~~\r\n"),
  );
});

test("resolves printable keys before shifted navigation and rejects combined modifiers", () => {
  expect(keyId("A", { name: "a", shift: true })).toBe("A");
  expect(keyId(undefined, { name: "down", shift: true })).toBe("Shift+Down");
  expect(keyId(undefined, { name: "a", meta: true })).toBe("Alt+a");
  expect(keyId("a", { name: "a", ctrl: true, meta: true })).toBeUndefined();
  expect(keyId(undefined, { name: "f2", ctrl: true })).toBeUndefined();
});

test.skipIf(process.platform === "win32")(
  "skips the bundled shim and prefers the first external Taube on PATH",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "monitor-path-"));
    const require = createRequire(import.meta.url);
    const manifest = require.resolve("@losoft/taube/package.json");
    const { bin } = require(manifest) as { bin: { taube: string } };
    const entry = resolve(dirname(manifest), bin.taube);
    const shimDir = join(directory, "shim");
    const external = join(directory, "taube");
    try {
      await mkdir(shimDir);
      await symlink(entry, join(shimDir, "taube"));
      await writeFile(external, "#!/bin/sh\n", { mode: 0o755 });
      expect(
        resolveTaube({ PATH: [shimDir, directory].join(delimiter) }),
      ).toEqual({
        origin: "external",
        executable: external,
        launcherPath: external,
        argvPrefix: [],
      });
      const node = Bun.which("node");
      if (!node) throw new Error("Need Node.js");
      await symlink(node, join(shimDir, "node"));
      expect(resolveTaube({ PATH: shimDir })).toEqual({
        origin: "installed",
        executable: join(shimDir, "node"),
        entryPath: entry,
        manifestPath: manifest,
        argvPrefix: [entry],
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test.skipIf(process.platform === "win32")(
  "rejects a settings path that resolves to the legacy config",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "monitor-config-"));
    const home = join(root, "taube");
    const xdg = join(root, "xdg");
    const legacy = join(xdg, "taube-monitor", "config.json");
    const previousHome = process.env.LOSOFT_TAUBE_HOME;
    const previousXdg = process.env.XDG_CONFIG_HOME;
    process.env.LOSOFT_TAUBE_HOME = home;
    process.env.XDG_CONFIG_HOME = xdg;
    try {
      await mkdir(join(home, "monitor"), { recursive: true });
      await mkdir(dirname(legacy), { recursive: true });
      const source = '{"mouseEnabled":true}\n';
      await writeFile(legacy, source);
      await symlink(legacy, join(home, "monitor", "config.json"));
      const document = await loadSettingsDocument();
      await expect(document.save({ mouseEnabled: false })).rejects.toThrow(
        "Monitor config.json and the legacy config share a path.",
      );
      expect(await Bun.file(legacy).text()).toBe(source);
    } finally {
      if (previousHome === undefined) delete process.env.LOSOFT_TAUBE_HOME;
      else process.env.LOSOFT_TAUBE_HOME = previousHome;
      if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = previousXdg;
      await rm(root, { recursive: true, force: true });
    }
  },
);

test.skipIf(process.platform === "win32")(
  "invalid live events show their line number, quit with failure, and restore the terminal",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "monitor-watch-"));
    try {
      await writeFile(
        join(root, "taube"),
        "#!/bin/sh\nprintf '%s\\n' '{\"type\":\"heartbeat\"}' '{'\nexec sleep 5\n",
        { mode: 0o755 },
      );
      let output = "";
      let quit = false;
      const decoder = new TextDecoder();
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
            cols: 120,
            rows: 24,
            data(terminal, bytes) {
              output += decoder.decode(bytes, { stream: true });
              if (!quit && output.includes("invalid event on line 2")) {
                quit = true;
                terminal.write("q");
              }
            },
          },
        },
      );
      const timeout = setTimeout(() => child.kill("SIGKILL"), 3000);
      try {
        expect(await child.exited, output).toBe(1);
        expect(output).toContain(
          "Taube watch stopped (invalid event on line 2)",
        );
        expect(output).toContain(
          "\x1b[?1006l\x1b[?1000l\x1b[0m\x1b[?25h\x1b[?1049l",
        );
      } finally {
        clearTimeout(timeout);
        child.terminal?.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test.skipIf(process.platform === "win32")(
  "keeps a queued watch live and stops the selected queued session with F3",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "monitor-queued-watch-"));
    const queued = { id: "sample-queued", target: "test", status: "queued" };
    const stopped = { ...queued, status: "interrupted" };
    try {
      await writeFile(
        join(root, "taube"),
        `#!/bin/sh
case "$2" in
  watch)
    printf '%s\\n' '${JSON.stringify({ type: "snapshot", sessions: [queued] })}'
    while [ ! -f "$TEST_STOP_RECEIPT" ]; do sleep 0.05; done
    printf '%s\\n' '${JSON.stringify({ type: "status", session: stopped })}'
    exec sleep 5
    ;;
  stop)
    [ "$#" = 4 ] && [ "$3" = "${queued.id}" ] && [ "$4" = "--all" ] || exit 1
    printf '%s\\n' '{"sessionId":"${queued.id}","status":"stopping"}'
    touch "$TEST_STOP_RECEIPT"
    ;;
esac
`,
        { mode: 0o755 },
      );
      let output = "";
      const decoder = new TextDecoder();
      const steps: [string, string][] = [
        ["F3 Stop", "\x1bOR"],
        ["Enter Stop  Esc Cancel", "\r"],
        ["1 interrupted", "q"],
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
            TEST_STOP_RECEIPT: join(root, "stop-receipt"),
          },
          terminal: {
            cols: 120,
            rows: 24,
            data(terminal, bytes) {
              output += Bun.stripANSI(decoder.decode(bytes, { stream: true }));
              const next = steps[0];
              if (!next || !output.includes(next[0])) return;
              steps.shift();
              terminal.write(next[1]);
            },
          },
        },
      );
      const timeout = setTimeout(() => child.kill("SIGKILL"), 3000);
      try {
        expect(await child.exited, output).toBe(0);
        expect(steps).toEqual([]);
        expect(output).toContain("WAIT");
        expect(output).not.toContain("Taube watch stopped");
      } finally {
        clearTimeout(timeout);
        child.terminal?.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test.skipIf(process.platform === "win32")(
  "F3 confirms the group then refreshes and stops only current run IDs with their dispatcher",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "monitor-group-stop-"));
    const member = {
      id: "original",
      status: "running",
      target: "test",
      dispatcher: "desk",
      group: { id: "review", label: "reviewer", index: 1, size: 2 },
    };
    const waiting = {
      ...member,
      id: "waiting",
      status: "queued",
      group: { ...member.group, label: "writer", index: 2 },
    };
    const original = JSON.stringify({
      type: "snapshot",
      sessions: [member, waiting],
    });
    const fresh = JSON.stringify({
      type: "snapshot",
      sessions: [
        { ...member, status: "failed" },
        { ...member, id: "resumed", resumedFromSessionId: member.id },
        waiting,
      ],
    });
    try {
      await writeFile(
        join(root, "taube"),
        `#!/bin/sh
case "$2 $3" in
  'watch --all') printf '%s\\n' '${original}'; exec sleep 15 ;;
  'watch --dispatcher') [ "$4" = desk ] || exit 1; printf '%s\\n' '${fresh}'; exec sleep 15 ;;
  'stop resumed') [ "$4 $5" = '--dispatcher desk' ] || exit 1; echo '{"sessionId":"resumed","status":"stopping"}';;
  'stop waiting') exit 1 ;;
esac
`,
        { mode: 0o755 },
      );
      let output = "";
      const steps: [string, string][] = [
        ["∥ review", "\r"],
        ["F3 Stop group", "\x1bOR"],
        ["Stop Taube group?", "\r"],
        ["writer · Unable to request session stop.", "q"],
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
            cols: 124,
            rows: 24,
            data(terminal, bytes) {
              output += Bun.stripANSI(new TextDecoder().decode(bytes));
              const next = steps[0];
              if (next && output.includes(next[0])) {
                steps.shift();
                terminal.write(next[1]);
              }
            },
          },
        },
      );
      const timeout = setTimeout(() => child.kill("SIGKILL"), 4000);
      try {
        expect(await child.exited, output.slice(-800)).toBe(0);
        expect(steps).toEqual([]);
        expect(output).not.toContain("reviewer ·");
      } finally {
        clearTimeout(timeout);
        child.terminal?.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
