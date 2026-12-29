import { expect, test } from "bun:test";
import type { MonitorSession } from "../../src/state/session.ts";
import { listEntries } from "../../src/state/session-groups.ts";
import {
  groupConversations,
  inspectedRuns,
} from "../../src/state/session-lineage.ts";
import { queueWaitMs } from "../../src/state/session-order.ts";

function run(id: string, fields: Partial<MonitorSession> = {}): MonitorSession {
  return { id, target: "test", status: "running", ...fields };
}

function member(id: string, index = 1, fields: Partial<MonitorSession> = {}) {
  return run(id, {
    group: { id: 'a:"b', label: id, index, size: 2 },
    ...fields,
  });
}

function stamp(seconds: number) {
  return new Date(seconds * 1000).toISOString();
}

test("admitted runs prefer the recorded wait, including zero", () => {
  const session = run("admitted", {
    queuedAt: stamp(1),
    runStartedAt: stamp(4),
  });
  expect(queueWaitMs(session)).toBe(3000);
  expect(queueWaitMs({ ...session, timing: { slotWaitMs: 0 } })).toBe(0);
});

test("runs stopped before admission prefer the time until they finished", () => {
  const session = run("stopped", {
    status: "interrupted",
    queuedAt: stamp(1),
    runStartedAt: null,
    timing: { slotWaitMs: 0 },
  });
  expect(queueWaitMs({ ...session, finishedAt: stamp(6) })).toBe(5000);
  expect(queueWaitMs(session)).toBe(0);
  expect(queueWaitMs(run("legacy", { startedAt: stamp(1) }))).toBeUndefined();
});

function onlyGroup(sessions: readonly MonitorSession[]) {
  const [entry, ...rest] = listEntries(sessions);
  if (entry?.kind !== "group" || rest.length)
    throw new Error("expected one group");
  return entry.group;
}

test("list order uses status buckets, timestamp fallbacks and ID ties without mutation", () => {
  const sessions = Object.freeze([
    run("invalid", { status: "queued", queuedAt: "invalid" }),
    run("z-finished", { status: "failed", finishedAt: stamp(2) }),
    run("unknown", { status: "paused" }),
    run("newer", { status: "interrupted", finishedAt: stamp(3) }),
    run("a-finished", { status: "completed", finishedAt: stamp(2) }),
    run("latest", { status: "queued", queuedAt: stamp(2) }),
    run("b-first", { status: "queued", queuedAt: stamp(1) }),
    run("missing-finish", { status: "failed" }),
    run("a-first", { status: "queued", queuedAt: stamp(1) }),
    run("a-missing", { status: "queued" }),
    run("running"),
  ]);
  expect(
    listEntries(sessions).map(
      (entry) => entry.kind === "session" && entry.session.id,
    ),
  ).toEqual([
    "running",
    "unknown",
    "a-first",
    "b-first",
    "latest",
    "a-missing",
    "invalid",
    "newer",
    "a-finished",
    "z-finished",
    "missing-finish",
  ]);
  expect(sessions[0].id).toBe("invalid");
});

test("group keys preserve host and dispatcher scope alongside legacy ungrouped sessions", () => {
  const legacy = run("legacy");
  const entries = listEntries([
    member("default"),
    member("same", 2, { host: "local", dispatcher: "" }),
    member("remote", 1, { host: "remote" }),
    member("dispatcher", 1, { dispatcher: "other" }),
    legacy,
  ]);
  expect(
    entries.map((entry) =>
      entry.kind === "group"
        ? [entry.group.key, entry.group.members.map(({ id }) => id)]
        : entry.session.id,
    ),
  ).toEqual([
    ['group:["local","","a:\\"b"]', ["default", "same"]],
    ['group:["local","other","a:\\"b"]', ["dispatcher"]],
    ['group:["remote","","a:\\"b"]', ["remote"]],
    "legacy",
  ]);
});

test.each([
  [
    "running",
    ["interrupted", "completed", "failed", "paused", "queued", "running"],
  ],
  ["queued", ["interrupted", "completed", "failed", "paused", "queued"]],
  ["paused", ["interrupted", "completed", "failed", "paused", "other"]],
  ["other", ["other", "paused", "completed"]],
  ["completed", ["interrupted", "failed", "completed"]],
  ["failed", ["interrupted", "failed"]],
  ["interrupted", ["interrupted"]],
] as const)("group status projects %s from %j", (expected, states) => {
  expect(
    onlyGroup(
      states.map((status, index) =>
        member(String(index), index + 1, { status }),
      ),
    ).summary.status,
  ).toBe(expected);
});

test("group member and summary projections retain admission, time and shared-directory rules", () => {
  const caller = { host: "claude", conversationId: "caller" };
  const shared = {
    dispatcher: "d",
    dispatcherProject: "/project",
    dispatcherCwd: "/invoke",
    host: "h",
  };
  const data = [
    member("b", 1, {
      ...shared,
      startedAt: stamp(2),
      cwd: "/b",
      finishedAt: stamp(20),
    }),
    member("a", 1, {
      ...shared,
      startedAt: stamp(2),
      cwd: "/a",
      finishedAt: stamp(10),
      permissionPending: true,
    }),
    member("legacy", 1, {
      ...shared,
      runStartedAt: null,
      startedAt: stamp(1),
      caller,
    }),
    member("admitted", 1, {
      ...shared,
      runStartedAt: stamp(3),
      startedAt: stamp(1),
      queuedAt: stamp(1),
    }),
    member("queued", 2, {
      ...shared,
      status: "queued",
      queuedAt: stamp(5),
      startedAt: stamp(1),
    }),
    member("queued-early", 2, {
      ...shared,
      status: "queued",
      queuedAt: stamp(4),
    }),
  ];
  const group = onlyGroup(data);
  expect(group.members.map(({ id }) => id)).toEqual([
    "legacy",
    "a",
    "b",
    "admitted",
    "queued",
    "queued-early",
  ]);
  expect(group.size).toBe(6);
  expect(group.summary).toMatchObject({
    ...shared,
    caller,
    cwd: "/project",
    requestId: 'a:"b',
    target: "6 agents",
    startedAt: stamp(2),
    queuedAt: stamp(4),
    finishedAt: undefined,
    permissionPending: true,
  });
  const finished = onlyGroup(
    data
      .slice(0, 2)
      .map((row) => ({ ...row, cwd: "/common", status: "completed" })),
  );
  expect(finished.summary).toMatchObject({
    cwd: "/common",
    finishedAt: stamp(20),
    queuedAt: undefined,
  });
  expect(onlyGroup([data[0]]).size).toBe(2);
});

test("group resumes keep all branches in traversal order and select by admission, recency and ties", () => {
  const root = member("root", 1, { requestId: "root-alias" });
  const link = (id: string, parent: string, fields: Partial<MonitorSession>) =>
    member(id, 1, { resumedFromSessionId: parent, ...fields });
  const dropped = link("dropped", "root", {
    status: "failed",
    startedAt: stamp(8),
  });
  const admitted = link("admitted", "root", {
    status: "completed",
    acpSessionId: "acp",
    startedAt: stamp(3),
  });
  const queued = link("queued", "root", {
    status: "queued",
    queuedAt: stamp(2),
    requestId: "near-alias",
  });
  const tie = link("tie", "root", { status: "queued", queuedAt: stamp(2) });
  const newer = link("newer", "root", { status: "queued", queuedAt: stamp(4) });
  const sole = link("sole", "queued", {
    status: "failed",
    startedAt: stamp(6),
  });
  expect(onlyGroup([root, dropped, admitted]).members[0].id).toBe("admitted");
  expect(onlyGroup([root, queued, newer]).members[0].id).toBe("newer");
  const group = onlyGroup([root, admitted, dropped, tie, queued, sole]);
  expect(group.size).toBe(2);
  expect(group.members[0]).toMatchObject({
    id: "sole",
    requestId: "near-alias",
    currentPathIds: ["root", "queued", "sole"],
    conversationRunIds: [
      "root",
      "queued",
      "sole",
      "tie",
      "admitted",
      "dropped",
    ],
  });
  expect(
    inspectedRuns(group.members[0], [
      root,
      admitted,
      dropped,
      tie,
      queued,
      sole,
    ]),
  ).toEqual({ ids: ["root", "queued", "sole"], incomplete: false });
  expect(onlyGroup([root, queued]).members[0].id).toBe("queued");
});

test("group resume links accept ancestry aliases and terminate around self links and detached cycles", () => {
  const root = member("root", 1, {
    conversationRunIds: ["root", "old"],
    resumedFromSessionId: "old",
    requestId: "alias",
  });
  const branch = member("branch", 1, { resumedFromSessionId: "old" });
  const group = onlyGroup([
    root,
    branch,
    member("cycle-a", 2, { resumedFromSessionId: "cycle-b" }),
    member("cycle-b", 2, { resumedFromSessionId: "cycle-a" }),
  ]);
  expect(group.members).toHaveLength(1);
  expect(group.members[0]).toMatchObject({
    id: "branch",
    requestId: "alias",
    currentPathIds: ["root", "branch"],
    conversationRunIds: ["root", "old", "branch"],
  });
});

test("ACP conversation traversal keeps linked runs together and reports incomplete ancestry", () => {
  const root = run("root", {
    acpSessionId: "acp",
    requestId: "first",
    resumedFromSessionId: "missing",
  });
  const followup = (id: string) =>
    run(id, {
      acpSessionId: "acp",
      resumedFromSessionId: "root",
      startedAt: stamp(2),
    });
  const other = run("independent", { acpSessionId: "acp" });
  const different = run("different", {
    acpSessionId: "other",
    resumedFromSessionId: "root",
  });
  const noAcp = run("no-acp", { resumedFromSessionId: "root" });
  const sessions = [
    followup("b"),
    other,
    root,
    followup("a"),
    different,
    noAcp,
  ];
  expect(inspectedRuns(sessions[0], sessions)).toEqual({
    ids: ["root", "a", "b"],
    incomplete: true,
  });
  expect(inspectedRuns(different, sessions)).toEqual({
    ids: ["different"],
    incomplete: true,
  });
  expect(inspectedRuns(noAcp, sessions)).toEqual({
    ids: ["no-acp"],
    incomplete: true,
  });
  const cycle = { ...root, resumedFromSessionId: "b" };
  expect(inspectedRuns(sessions[0], [sessions[0], cycle])).toEqual({
    ids: ["root", "b"],
    incomplete: true,
  });
  expect(groupConversations(sessions)).toEqual([
    other,
    different,
    noAcp,
    {
      ...sessions[0],
      requestId: "first",
      conversationRunIds: ["root", "a", "b"],
    },
  ]);
});
