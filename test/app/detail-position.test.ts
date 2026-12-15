import { expect, test } from "bun:test";
import {
  restoreTimelineRow,
  retainPath,
} from "../../src/app/detail-position.ts";
import { createDashboard } from "../../src/dashboard.ts";
import { scopeSession } from "../../src/hosts.ts";
import type { MonitorSession } from "../../src/state/session.ts";
import { timelineLayout } from "../../src/timeline.ts";
import type { Transcript, Turn } from "../../src/turns.ts";

const first: MonitorSession = {
  id: "run-1",
  acpSessionId: "example",
  status: "running",
  target: "test",
};
const next: MonitorSession = {
  ...first,
  id: "run-2",
  resumedFromSessionId: first.id,
  dispatcherProject: "/synthetic/project",
  cwd: "/synthetic/project/member",
};
const answer: Turn = {
  number: 1,
  startedAt: "2026-01-01T10:00:00Z",
  finishedAt: null,
  status: "running",
  stopReason: null,
  prompt: "Read this",
  response: Array.from({ length: 60 }, (_, i) => `Answer line ${i + 1}`).join(
    "\n",
  ),
};
const followUp = { ...answer, prompt: "Follow-up", response: "New text" };
const ready = (
  sessionId: string,
  ...turns: Turn[]
): Extract<Transcript, { kind: "ready" }> => ({
  sessionId,
  kind: "ready",
  turns,
});

function inspector(width = 80, height = 20) {
  const ui = createDashboard();
  const draw = (rows: MonitorSession[], view?: Transcript) =>
    Bun.stripANSI(ui.render(rows, "Synthetic", width, height, 0, view));
  return { ui, draw };
}

function visibleAnswer(frame: string) {
  const rows = frame.split("\n");
  const row = rows.findIndex((line) => /Answer line \d+/.test(line));
  expect(row).toBeGreaterThanOrEqual(0);
  return { row, line: rows[row].match(/Answer line \d+/)?.[0] };
}

test.each([
  [42, undefined],
  [104, "answer-message"],
] as const)(
  "retains the answer line and terminal row at width %i",
  (width, messageId) => {
    const { ui, draw } = inspector(width);
    const earlier = { ...first, id: "run-0", status: "completed" };
    const inspected = { ...first, resumedFromSessionId: earlier.id };
    const continued = [earlier, inspected, next];
    const original = { ...answer, messageId };
    draw([inspected]);
    ui.key("enter");
    expect(draw([inspected], ready(first.id, original))).toContain(
      "Answer line 60",
    );
    ui.key("pageup");
    const anchor = visibleAnswer(draw([inspected], ready(first.id, original)));
    expect(visibleAnswer(draw(continued))).toEqual(anchor);
    expect(visibleAnswer(draw(continued, ready("foreign", followUp)))).toEqual(
      anchor,
    );
    expect(
      visibleAnswer(draw(continued, { sessionId: next.id, kind: "loading" })),
    ).toEqual(anchor);
    expect(ui.inspectedSessionId()).toBe(next.id);
    const combined = {
      ...ready(
        next.id,
        { ...followUp, runId: earlier.id, response: "Earlier answer" },
        { ...original, runId: first.id, number: 2, sourceTurnNumber: 1 },
        { ...followUp, runId: next.id, number: 3, sourceTurnNumber: 1 },
      ),
      runs: continued,
    };
    expect(visibleAnswer(draw(continued, combined))).toEqual(anchor);
  },
);

test("follows a new run and an explicit open uses that session's end", () => {
  const { ui, draw } = inspector();
  draw([first]);
  ui.key("enter");
  draw([first], ready(first.id, answer));
  expect(draw([first, next])).toContain("Answer line 60");
  expect(draw([first, next], ready(next.id, followUp))).toContain("New text");
  expect(
    draw(
      [first, next],
      ready(next.id, { ...followUp, response: "More text arrived" }),
    ),
  ).toContain("More text arrived");
  ui.key("escape");
  const otherHost = scopeSession("worker", next);
  draw([otherHost]);
  ui.key("enter");
  expect(draw([otherHost], ready(next.id, followUp))).toContain(
    "Loading turns",
  );
  expect(draw([otherHost], ready(otherHost.id, answer))).toContain(
    "Answer line 60",
  );
  ui.resetSourceContext();
  draw([otherHost]);
  ui.key("enter");
  expect(draw([otherHost])).toContain("Loading turns");
  expect(draw([otherHost])).not.toContain("Answer line");
});

test.each(["up", "pageup", "wheelUp"] as const)(
  "keeps following a short transcript after a no-op %s",
  (action) => {
    const { ui, draw } = inspector(80, 30);
    const rows = [first];
    const initial = ready(first.id, followUp);
    draw(rows);
    ui.key("enter");
    const frame = draw(rows, initial);
    expect(frame).toContain("New text");
    if (action === "wheelUp") ui.mouse({ kind: action, x: 10, y: 8 });
    else ui.key(action);
    expect(draw(rows, initial)).toBe(frame);
    expect(draw(rows, ready(first.id, answer))).toContain("Answer line 60");
  },
);

test.each(["escape", "left"])(
  "%s clears the paused anchor and transcript before reopening the same conversation",
  (close) => {
    const { ui, draw } = inspector();
    const rows = [first];
    const view = ready(first.id, answer);
    draw(rows);
    ui.key("enter");
    expect(draw(rows, view)).toContain("Answer line 60");
    ui.key("pageup");
    expect(draw(rows, view)).not.toContain("Answer line 60");
    ui.key(close);
    ui.key("enter");
    const loading = draw(rows);
    expect(loading).toContain("Loading turns");
    expect(loading).not.toContain("Answer line");
    expect(draw(rows, view)).toContain("Answer line 60");
  },
);

test.each(["escape", "left"])(
  "%s clears retained details before opening another row on the stale host",
  (close) => {
    const { ui, draw } = inspector();
    const other = { ...first, id: "unrelated", acpSessionId: "unrelated" };
    const rows = [first, other];
    draw(rows);
    ui.key("home");
    if (ui.selectedSessionId() !== first.id) ui.key("down");
    ui.key("enter");
    expect(draw(rows, ready(first.id, answer))).toContain("Answer line 60");
    ui.setSourceStale("local", true);
    expect(draw(rows)).toContain("Answer line 60");
    ui.key(close);
    expect(ui.inspectedSessionId()).toBeUndefined();
    ui.key("home");
    if (ui.selectedSessionId() !== other.id) ui.key("down");
    ui.key("enter");
    expect(ui.inspectedSessionId()).toBe(other.id);
    const reopened = draw(rows);
    expect(reopened).toContain("Inspected source stale");
    expect(reopened).not.toContain("Answer line");
  },
);

test.each([true, false])(
  "retains through source loss and expires on terminal results (paused %s)",
  (paused) => {
    const { ui, draw } = inspector();
    draw([first]);
    ui.key("enter");
    draw([first], ready(first.id, answer));
    if (paused) ui.key("pageup");
    const view = draw([first], ready(first.id, answer));
    ui.setSourceStale("local", true);
    const retired = draw([], ready(first.id, followUp));
    expect(retired).toContain("stale");
    expect(retired).not.toContain("New text");
    expect(visibleAnswer(retired)).toEqual(visibleAnswer(view));
    ui.setSourceStale("local", false);
    expect(
      draw([first, next], { sessionId: next.id, kind: "loading" }),
    ).toContain("Answer line");
    const failed = draw([first, next], { sessionId: next.id, kind: "error" });
    expect(failed).not.toContain("Answer line");
    expect(
      draw([first, next], { sessionId: next.id, kind: "loading" }),
    ).not.toContain("Answer line");
    expect(
      draw([first, next], ready(next.id, answer)).includes("Answer line 60"),
    ).toBe(!paused);
  },
);

test("restores deleted anchors using the nearest preceding or following item", () => {
  const item = (key: string, start: number, end: number) => ({
    key,
    start,
    end,
    message: false,
    expandable: false,
  });
  const previous = [item("a", 0, 3), item("b", 4, 20), item("c", 21, 28)];
  expect(
    restoreTimelineRow(
      previous,
      [item("a", 8, 10), item("c", 11, 25)],
      10,
      true,
    ),
  ).toBe(9);
  expect(restoreTimelineRow(previous, [item("a", 8, 9)], 10, true)).toBe(8);
  expect(restoreTimelineRow(previous, [item("c", 11, 25)], 10, true)).toBe(17);
  expect(restoreTimelineRow(previous, [item("d", 3, 10)], 10, true)).toBe(3);
  expect(restoreTimelineRow(previous, [], 10, true)).toBeUndefined();
});

test("filtering a run-less transcript preserves its implicit run and setup", () => {
  const view = {
    ...ready(first.id, answer, { ...followUp, runId: "other-branch" }),
    runEvents: [{ type: "text" as const, at: answer.startedAt, text: "Setup" }],
  };
  expect(retainPath(view, [first.id])).toEqual({
    ...view,
    runs: undefined,
    turns: [answer],
    messages: undefined,
  });
});

test("the last rendered row of an item stays anchored to that item", () => {
  const view = ready(first.id, followUp, { ...answer, number: 2 });
  const layout = timelineLayout(
    view,
    80,
    new Set(),
    () => "time",
    (body) => body.split("\n"),
    0,
    first,
  );
  const item = layout.items[0];
  const last = item.end - 1;
  expect(layout.rows[last]).toContain("Follow-up");
  const moved = layout.items.map((entry) => ({
    ...entry,
    start: entry.start + 2,
    end: entry.end + 2,
  }));
  expect(restoreTimelineRow(layout.items, moved, last, true)).toBe(last + 2);
});

test("a larger viewport does not resume a paused reader who reaches the end", () => {
  const { ui, draw } = inspector();
  const rows = [first];
  const view = ready(first.id, answer);
  draw(rows);
  ui.key("enter");
  draw(rows, view);
  ui.key("pageup");
  expect(draw(rows, view)).not.toContain("Answer line 60");
  expect(ui.render(rows, "Synthetic", 80, 100, 0, view)).toContain(
    "Answer line 60",
  );
  const longer = ready(first.id, {
    ...answer,
    response: `${answer.response}\nNew tail`,
  });
  expect(draw(rows, longer)).not.toContain("New tail");
  ui.key("end");
  expect(draw(rows, longer)).toContain("New tail");
});

test("expanding the last focused block while paused reveals the start of the block", () => {
  const { ui, draw } = inspector();
  const rows = [first];
  const events = Array.from({ length: 45 }, (_, i) => ({
    type: "tool" as const,
    toolCallId: `tool-${i}`,
    title: `Synthetic tool ${i + 1}`,
    kind: "read",
    status: "completed",
    startedAt: answer.startedAt,
    finishedAt: answer.startedAt,
  }));
  const view = ready(first.id, answer, { ...followUp, number: 2, events });
  draw(rows);
  ui.key("enter");
  expect(draw(rows, view)).toContain("▸ 45 tool calls");
  ui.key("pageup");
  draw(rows, view);
  ui.key("p");
  const expanded = draw(rows, view);
  expect(expanded).toContain("▾ 45 tool calls");
  expect(expanded).toContain("Synthetic tool 1");
  expect(expanded).not.toContain("Synthetic tool 45");
});

test("a queued group continuation retains only the shared branch while loading", () => {
  const { ui, draw } = inspector();
  const group = { id: "example-group", label: "member", index: 1, size: 1 };
  const root = { ...first, group, status: "completed" };
  const oldBranch = { ...next, group, status: "completed" };
  const queued = {
    ...next,
    id: "queued",
    group,
    status: "queued",
    acpSessionId: undefined,
  };
  const shared = {
    ...followUp,
    runId: root.id,
    response: "Shared root answer",
  };
  draw([root, oldBranch]);
  ui.key("enter");
  ui.key("enter");
  const initial = {
    ...ready(oldBranch.id, shared, {
      ...answer,
      runId: oldBranch.id,
      number: 2,
    }),
    runs: [root, oldBranch],
  };
  expect(draw([root, oldBranch], initial)).toContain("Answer line 60");
  ui.key("pageup");
  expect(draw([root, oldBranch], initial)).toContain("Answer line");
  const loading = draw([root, oldBranch, queued], {
    sessionId: queued.id,
    kind: "loading",
  });
  expect(ui.inspectedSession()?.currentPathIds).toEqual([root.id, queued.id]);
  expect(loading).toContain("Shared root answer");
  expect(loading).not.toContain("Answer line");
  const empty = draw([root, oldBranch, queued], {
    ...ready(queued.id),
    runs: [],
  });
  expect(empty).toContain("No turns yet.");
  expect(empty).not.toContain("Shared root answer");
  expect(
    draw([root, oldBranch, queued], ready(queued.id, answer)),
  ).not.toContain("Answer line 60");
});

test("group details follow the inspected lineage when member indices change", () => {
  const { ui, draw } = inspector();
  const group = { id: "example-group", label: "member", index: 1, size: 2 };
  const root = { ...first, group };
  const sibling = {
    ...first,
    id: "unrelated",
    group: { ...group, index: 2, label: "sibling" },
  };
  const continued = { ...next, group: { ...group, index: 2 } };
  const reordered = { ...sibling, group: { ...sibling.group, index: 1 } };
  const updated = [root, continued, reordered];
  draw([root, sibling]);
  ui.key("enter");
  ui.key("enter");
  draw([root, sibling], ready(root.id, answer));
  ui.key("pageup");
  const anchor = visibleAnswer(draw([root, sibling], ready(root.id, answer)));
  const loading = draw(updated, {
    kind: "loading",
    sessionId: continued.id,
  });
  expect(ui.inspectedSessionId()).toBe(continued.id);
  expect(visibleAnswer(loading)).toEqual(anchor);
  const replacement = {
    ...ready(
      continued.id,
      { ...answer, runId: root.id, sourceTurnNumber: 1 },
      { ...followUp, runId: continued.id, number: 2, sourceTurnNumber: 1 },
    ),
    runs: [root, continued],
  };
  expect(visibleAnswer(draw(updated, replacement))).toEqual(anchor);
});
