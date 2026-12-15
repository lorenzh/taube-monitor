import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stopConfirmation } from "../src/dialog.ts";
import {
  createSessionStop,
  groupStopReason,
  latestStopRun,
  requestSessionStop,
  stopGroup,
} from "../src/session-stop.ts";
import type { MonitorSession } from "../src/state/session.ts";
import { listEntries } from "../src/state/session-groups.ts";

import { scopeArgs } from "../src/turns.ts";

const first: MonitorSession = {
  id: "sample-first",
  acpSessionId: "sample-acp",
  target: "codex",
  status: "running",
};
const resumed: MonitorSession = {
  ...first,
  id: "sample-resumed",
  resumedFromSessionId: first.id,
};

test("stop uses the latest displayed run and cancels if it resumes before confirmation", () => {
  let selected = first.id;
  let runs = [first];
  const requested: string[] = [];
  const stop = createSessionStop(
    () => latestStopRun(selected, runs),
    async (id) => {
      requested.push(id);
      return "accepted";
    },
    () => {},
  );

  stop.open();
  expect(stop.confirmation).toBe(first.id);
  stop.setShown(true);
  runs = [{ ...first, status: "completed" }, resumed];
  stop.confirm();
  expect(stop.confirmation).toBeUndefined();
  expect(stop.message(resumed)).toContain("Stop canceled");
  expect(requested).toEqual([]);

  // The screen has caught up and an earlier transcript turn may still be open.
  selected = resumed.id;
  stop.open();
  expect(stop.confirmation).toBe(resumed.id);
  stop.confirm();
  expect(requested).toEqual([]);
  stop.setShown(true);
  stop.cancel();
  stop.confirm();
  expect(requested).toEqual([]);

  stop.open();
  stop.setShown(true);
  stop.confirm();
  expect(requested).toEqual([resumed.id]);
});

test("in-flight and accepted requests stay pending until the watch changes the run status", async () => {
  const receipt = Promise.withResolvers<"accepted">();
  const updated = Promise.withResolvers<void>();
  let current = first;
  let calls = 0;
  const stop = createSessionStop(
    () => current,
    () => {
      calls++;
      return receipt.promise;
    },
    updated.resolve,
  );
  expect(stop.canStop(current)).toBe(true);
  stop.open();
  stop.setShown(true);
  stop.confirm();
  expect(stop.message(current)).toContain("Sending stop request");
  stop.open();
  expect(stop.confirmation).toBeUndefined();

  receipt.resolve("accepted");
  await updated.promise;
  expect(current.status).toBe("running");
  expect(stop.message(current)).toContain("Waiting for Taube");
  stop.open();
  expect(stop.confirmation).toBeUndefined();
  expect(calls).toBe(1);

  current = { ...first, status: "interrupted" };
  expect(stop.canStop(current)).toBe(false);
  expect(stop.message(current)).toBeUndefined();
});

test("confirmation cannot stop a different selection or a run that just finished", () => {
  let current = first;
  const requested: string[] = [];
  const stop = createSessionStop(
    () => current,
    async (id) => {
      requested.push(id);
      return "accepted";
    },
    () => {},
  );
  stop.open();
  stop.setShown(true);
  current = resumed;
  stop.confirm();
  expect(stop.confirmation).toBeUndefined();
  expect(stop.message(resumed)).toContain("Stop canceled");

  stop.open();
  stop.setShown(true);
  current = { ...resumed, status: "completed" };
  stop.validate();
  expect(stop.confirmation).toBeUndefined();
  expect(stop.canStop(current)).toBe(false);
  stop.confirm();
  expect(requested).toEqual([]);
});

test("offline sessions cannot stop and a failed request can be retried", async () => {
  const offline = createSessionStop(
    () => first,
    undefined,
    () => {},
  );
  offline.open();
  expect(offline.confirmation).toBeUndefined();

  const updated = Promise.withResolvers<void>();
  const stop = createSessionStop(
    () => first,
    async () => "failed",
    updated.resolve,
  );
  stop.open();
  stop.setShown(true);
  stop.confirm();
  await updated.promise;
  expect(stop.message(first)).toBe("Unable to request session stop.");
  stop.open();
  expect(stop.confirmation).toBe(first.id);
});

test("confirmation must fit the exact run ID before Enter can act", () => {
  const id = "sample-resumed-0000000000000000000000000000000000000000";
  const background = Array.from({ length: 16 }, () => " ".repeat(32)).join(
    "\n",
  );
  const dialog = stopConfirmation(background, 32, 16, id);
  expect(dialog.ready).toBe(true);
  expect(Bun.stripANSI(dialog.frame).replace(/[^a-z0-9-]/g, "")).toContain(id);
  expect(stopConfirmation(background, 12, 16, id).ready).toBe(false);
  expect(stopConfirmation(background, 32, 2, id).ready).toBe(false);
});

test.skipIf(process.platform === "win32")(
  "stop spawns Taube with the exact ID, scope and home and validates the receipt",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "taube-stop-"));
    const executable = join(root, "taube");
    const argsFile = join(root, "args.json");
    const env = {
      ...process.env,
      PATH: `${root}:${process.env.PATH}`,
      LOSOFT_TAUBE_HOME: join(root, "synthetic home"),
      TEST_STOP_ARGS_FILE: argsFile,
      TEST_STOP_CASE: "accepted",
    };
    try {
      await writeFile(
        executable,
        `#!${process.execPath}
const argv = process.argv.slice(2);
await Bun.write(process.env.TEST_STOP_ARGS_FILE, JSON.stringify({
  argv,
  home: process.env.LOSOFT_TAUBE_HOME,
}));
switch (process.env.TEST_STOP_CASE) {
  case "wrong-run":
    console.log(JSON.stringify({ sessionId: "other", status: "stopping" }));
    break;
  case "wrong-status":
    console.log(JSON.stringify({ sessionId: argv[2], status: "interrupted" }));
    break;
  case "malformed":
    console.log("invalid JSON");
    break;
  case "old":
    console.error("Unknown subcommand 'stop' (synthetic diagnostic)");
    process.exitCode = 1;
    break;
  default:
    console.log(JSON.stringify({ sessionId: argv[2], status: "stopping" }));
    if (process.env.TEST_STOP_CASE === "failure") {
      console.error("synthetic private diagnostic");
      process.exitCode = 1;
    }
}
`,
      );
      await chmod(executable, 0o700);

      for (const [scope, flags] of [
        [{ kind: "all" }, ["--all"]],
        [{ kind: "mine" }, ["--mine"]],
        [
          { kind: "dispatcher", id: "sample worker" },
          ["--dispatcher", "sample worker"],
        ],
      ] as const) {
        expect(await requestSessionStop(scope, resumed.id, env)).toBe(
          "accepted",
        );
        expect(await Bun.file(argsFile).json()).toEqual({
          argv: ["sessions", "stop", resumed.id, ...flags],
          home: env.LOSOFT_TAUBE_HOME,
        });
      }
      const raw = 'id "quoted" & | %PATH%';
      expect(await requestSessionStop({ kind: "all" }, raw, env)).toBe(
        "accepted",
      );
      expect((await Bun.file(argsFile).json()).argv).toEqual([
        "sessions",
        "stop",
        raw,
        "--all",
      ]);
      for (const [mode, result] of [
        ["wrong-run", "invalid"],
        ["wrong-status", "invalid"],
        ["malformed", "invalid"],
        ["old", "unsupported"],
        ["failure", "failed"],
      ] as const) {
        expect(
          await requestSessionStop({ kind: "all" }, resumed.id, {
            ...env,
            TEST_STOP_CASE: mode,
          }),
        ).toBe(result);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("group stop requires every active owner and refreshes the resolved runs after confirmation", async () => {
  const membership = { id: "review", index: 1, label: "code", size: 3 };
  const source = { ...first, group: membership, dispatcher: "desk" };
  const queued = {
    ...source,
    id: "waiting",
    acpSessionId: undefined,
    status: "queued",
    group: { ...membership, index: 2, label: "docs" },
  };
  const completed = {
    ...source,
    id: "old",
    status: "completed",
    group: { ...membership, index: 3, label: "tests" },
  };
  const next = { ...source, id: "current", resumedFromSessionId: source.id };
  const [entry] = listEntries([source, queued, completed]);
  if (entry.kind !== "group") throw new Error("Missing group");
  expect(
    groupStopReason({
      ...entry.group,
      summary: { ...entry.group.summary, dispatcher: undefined },
    }),
  ).toContain("missing recorded dispatcher");
  expect(
    groupStopReason({
      ...entry.group,
      members: [source, { ...queued, dispatcher: undefined }],
    }),
  ).toContain("missing recorded dispatcher");
  const calls: string[][] = [];
  const settled = Promise.withResolvers<void>();
  const control = createSessionStop(
    () => entry.group.summary,
    async (id) => ({
      message: await stopGroup(
        id,
        async () => {
          calls.push(["refresh"]);
          return [source, next, queued, completed];
        },
        async (scope, run) => {
          calls.push(["stop", run, ...scopeArgs(scope)]);
          return run === queued.id ? "failed" : "accepted";
        },
      ),
    }),
    settled.resolve,
  );
  control.open();
  control.confirm();
  expect(calls).toEqual([]);
  control.setShown(true);
  control.confirm();
  await settled.promise;
  expect(calls).toEqual([
    ["refresh"],
    ["stop", "current", "--dispatcher", "desk"],
    ["stop", "waiting", "--dispatcher", "desk"],
  ]);
  expect(control.message(entry.group.summary)).toContain(
    "docs · Unable to request session stop.",
  );
});
