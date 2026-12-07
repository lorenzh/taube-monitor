import type { EngineInterface, Register, Timer } from "claude-code";
import {
  CustomHomeUnsupported,
  type Reader,
  reader,
  type Session,
} from "./reader";

const pane = "taube-sessions";
const command = "taube-sessions";

const pageSize = 5;

type Overview = Awaited<ReturnType<Reader["sessions"]>>;
type Turns = NonNullable<Awaited<ReturnType<Reader["turns"]>>>;
type Retry = { failures: number; skip: number };
type Disclosure = { turns?: Turns; unavailable?: boolean; retry: Retry };
type Refresh = "poll" | "bind" | "turns" | "rebind";

function retry(): Retry {
  return { failures: 0, skip: 0 };
}
function failed(read: Retry) {
  read.failures = Math.min(4, read.failures + 1);
  // First retry on the next tick, then at 8, 16 and at most 32 seconds.
  read.skip = 2 ** (read.failures - 1) - 1;
}
function due(read: Retry, reason: Refresh) {
  if (reason !== "poll" || !read.skip) return true;
  read.skip--;
  return false;
}

let timer: Timer | undefined;
let handoff: Timer | undefined;
let ending: string | undefined;
let binding: object | undefined;
let busy = false;
let followup: (() => void) | undefined;
let generation = 0;
let scope: string | undefined;
let overview: Overview | undefined;
let listRetry = retry();
let notice = "Loading sessions…";
let page = 0;
let selection: string | undefined;
let disclosure: Disclosure | undefined;

function back() {
  selection = undefined;
  disclosure = undefined;
}
function clear(message: string) {
  overview = undefined;
  scope = undefined;
  listRetry = retry();
  page = 0;
  notice = message;
  back();
}
function view() {
  return JSON.stringify([
    overview,
    notice,
    listRetry.failures > 0,
    page,
    selection,
    disclosure && [
      disclosure.turns,
      disclosure.unavailable,
      disclosure.retry.failures > 0,
    ],
  ]);
}

async function localReader($: EngineInterface) {
  const info = await $.session.info();
  if (info.isHosted || info.isWorkspaceRemote) return;
  return reader($, info.platform);
}

function queueRefresh($: EngineInterface, reason: Refresh, current: number) {
  // Drop timer ticks. Only the newest unsatisfied disclosure or bind needs work.
  if (reason === "poll") return;
  const wanted = disclosure;
  followup = () => {
    if (generation === current && (reason === "bind" || disclosure === wanted))
      void refresh($, reason);
  };
}

function finishRefresh($: EngineInterface, current: number, before: string) {
  busy = false;
  if (current === generation && before !== view()) $.ui.invalidate("ui.render");
  const again = followup;
  followup = undefined;
  again?.();
}

function canRead(source: Reader | undefined): source is Reader {
  return !!source && (ending === undefined || source.conversation !== ending);
}

function clearForSource(source: Reader | undefined) {
  clear(source ? "Loading sessions…" : "Local caller unavailable");
}

function confirmScope(
  $: EngineInterface,
  source: Reader,
  latest: Reader | undefined,
  reason: Refresh,
) {
  if (latest?.scope === source.scope) return true;
  clearForSource(latest);
  if (latest && reason !== "rebind")
    followup = () => {
      void refresh($, "rebind");
    };
  return false;
}

function listAction(reason: Refresh) {
  if (reason === "turns" && overview && !listRetry.failures) return "reuse";
  return due(listRetry, reason) ? "read" : "skip";
}

function pendingTurns(rows: Overview | null | undefined, reason: Refresh) {
  const request = disclosure;
  const id = selection;
  // A disclosure opened while the list was in flight is included in this pass.
  followup = undefined;
  if (
    rows &&
    request &&
    id &&
    rows.rows.some((row) => row.id === id) &&
    due(request.retry, reason)
  )
    return { request, id, legacy: rows.legacy };
}

function publishList(list: Overview) {
  listRetry = retry();
  overview = list;
  page = Math.min(
    page,
    Math.max(0, Math.ceil(list.rows.length / pageSize) - 1),
  );
  if (!list.rows.some((row) => row.id === selection)) back();
}

function publishTurns(request: Disclosure, turns: Turns | null | undefined) {
  if (disclosure !== request) return;
  if (turns === null) {
    failed(request.retry);
    return;
  }
  request.turns = turns;
  request.unavailable = turns === undefined;
  if (turns === undefined) failed(request.retry);
  else request.retry = retry();
}

function publishReads(
  list: Overview | null | undefined,
  listError: string,
  pending: ReturnType<typeof pendingTurns>,
  turns: Turns | null | undefined,
) {
  if (list === null) {
    failed(listRetry);
    notice = listError;
    return;
  }
  if (list) publishList(list);
  if (pending) publishTurns(pending.request, turns);
}

function listFailure(error: unknown) {
  return error instanceof CustomHomeUnsupported
    ? error.message
    : "Sessions unavailable";
}

function refresh($: EngineInterface, reason: Refresh) {
  if (!timer || binding) return;
  const current = generation;
  if (busy) {
    queueRefresh($, reason, current);
    return;
  }
  busy = true;
  void refreshCurrent($, reason, current);
}

async function refreshCurrent(
  $: EngineInterface,
  reason: Refresh,
  current: number,
) {
  let before = view();
  try {
    const source = await localReader($);
    if (current !== generation) return;
    if (!canRead(source)) {
      clearForSource(source);
      return;
    }
    ending = undefined;
    if (source.scope !== scope) {
      clear("Loading sessions…");
      scope = source.scope;
      before = view();
      $.ui.invalidate("ui.render");
    }

    // Undefined is an unrequested list, null is a failed read.
    let list: Overview | null | undefined;
    let listError = "Sessions unavailable";
    const action = listAction(reason);
    if (action === "skip") return;
    if (action === "read")
      list = await source.sessions().catch((error: unknown) => {
        listError = listFailure(error);
        return null;
      });

    if (current !== generation) return;
    const pending = pendingTurns(list === undefined ? overview : list, reason);
    const turns = pending
      ? await source.turns(pending.id, pending.legacy).catch(() => null)
      : undefined;
    if (current !== generation) return;

    // A home, cwd or conversation can change during I/O without a lifecycle
    // hook. Re-establish ownership before publishing a result OR retaining it.
    const latest = await localReader($);
    if (current !== generation) return;
    if (!confirmScope($, source, latest, reason)) return;

    publishReads(list, listError, pending, turns);
  } catch {
    // The host could not establish the scope. Cached data is unsafe here.
    if (current === generation) clear("Local caller unavailable");
  } finally {
    finishRefresh($, current, before);
  }
}

// The ending hook can still see the old id after it returns. These short
// probes only ask the SDK; no CLI process starts until a new id is bound.
const handoffDelays = [1, 50, 200, 500];
function probeHandoff($: EngineInterface, current: number, attempt = 0) {
  const wait = handoffDelays[attempt];
  if (!timer || wait === undefined) return;
  handoff = $.clock.after(wait, async () => {
    const id = await $.session.id().catch(() => undefined);
    if (generation !== current || ending === undefined) return;
    if (id && id !== ending) void refresh($, "bind");
    else probeHandoff($, current, attempt + 1);
  });
}

function start($: EngineInterface) {
  if (timer) return;
  timer = $.clock.every(4000, () => {
    void refresh($, "poll");
  });
  void refresh($, "bind");
}
function stop() {
  generation++;
  timer?.cancel();
  timer = undefined;
  handoff?.cancel();
  handoff = undefined;
  ending = undefined;
  binding = undefined;
  followup = undefined;
  clear("Loading sessions…");
}

type Components = ReturnType<EngineInterface["ui"]["resolve"]>;

function staleNotice(Text: Components["Text"]) {
  if (!listRetry.failures) return;
  return (
    <Text>
      {notice === "Sessions unavailable"
        ? "Sessions stale · showing last read"
        : `${notice} Showing last read.`}
    </Text>
  );
}

function turnsMessage(request: Disclosure) {
  if (
    request.unavailable ||
    (!request.turns && (request.retry.failures || listRetry.failures))
  )
    return "Turns unavailable";
  return request.turns ? "No turns yet" : "Loading turns…";
}

function renderTurns({ Box, Text }: Components, request: Disclosure) {
  if (!request.turns?.length) return <Text>{turnsMessage(request)}</Text>;
  return request.turns.map((t) => (
    <Box key={String(t.number)} flexDirection="column">
      <Text>
        Turn {t.number} · {t.status}
      </Text>
      <Text>Prompt · {t.prompt}</Text>
      <Text>Answer · {t.response}</Text>
    </Box>
  ));
}

function renderSession(
  ui: Components,
  selected: Session,
  stale: JSX.Element | undefined,
  redraw: () => void,
  $: EngineInterface,
) {
  const { Box, Text, Button } = ui;
  return (
    <Box flexDirection="column">
      {stale}
      <Button
        key="back"
        label="Back to sessions"
        hotkey="b"
        onPress={() => {
          back();
          redraw();
        }}
      />
      <Text>
        {selected.alias || selected.id} · {selected.target}
        {" ·"} {selected.status}
      </Text>
      <Text>ID {selected.id}</Text>
      {selected.cwd && <Text>Directory {selected.cwd}</Text>}
      {selected.model && <Text>Model {selected.model}</Text>}
      <Button
        key="turns"
        hotkey="t"
        label={disclosure ? "Hide turns" : "Show turns"}
        onPress={() => {
          if (selection !== selected.id) return;
          disclosure = disclosure ? undefined : { retry: retry() };
          redraw();
          if (disclosure) void refresh($, "turns");
        }}
      />
      {disclosure?.turns &&
        (disclosure.retry.failures > 0 || listRetry.failures > 0) && (
          <Text>Turns stale · showing last read</Text>
        )}
      {disclosure && renderTurns(ui, disclosure)}
    </Box>
  );
}

function selectSession(
  id: string,
  version: number,
  owner: string | undefined,
  redraw: () => void,
) {
  if (
    generation !== version ||
    scope !== owner ||
    !overview?.rows.some((row) => row.id === id)
  )
    return;
  selection = id;
  disclosure = undefined;
  redraw();
}

function overviewSummary(list: Overview) {
  if (!list.total) return "No Taube sessions for this conversation";
  return `${list.running} running · ${list.total} ${list.total === 1 ? "session" : "sessions"}`;
}

function renderSessionList(
  { Box, Text, Button }: Components,
  list: Overview,
  stale: JSX.Element | undefined,
  redraw: () => void,
) {
  const version = generation;
  const owner = scope;
  const pages = Math.ceil(list.rows.length / pageSize);
  return (
    <Box flexDirection="column">
      {stale}
      {list.legacy && <Text>Legacy CLI · exact dispatcher only</Text>}
      <Text>{overviewSummary(list)}</Text>
      {list.rows.slice(page * pageSize, (page + 1) * pageSize).map((s, i) => (
        <Button
          key={s.id}
          hotkey={String(i + 1)}
          label={`${i + 1}  ${s.alias || s.id} · ${s.target} · ${s.status}`}
          onPress={() => selectSession(s.id, version, owner, redraw)}
        />
      ))}
      {pages > 1 && (
        <Text>
          Page {page + 1} of {pages}
        </Text>
      )}
      {page > 0 && (
        <Button
          key="previous"
          label="Previous page"
          onPress={() => {
            page--;
            redraw();
          }}
        />
      )}
      {page + 1 < pages && (
        <Button
          key="next"
          label="Next page"
          onPress={() => {
            page++;
            redraw();
          }}
        />
      )}
      {list.total > list.rows.length && (
        <Text>Showing the newest {list.rows.length} sessions</Text>
      )}
    </Box>
  );
}

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    await $.command.register({
      name: command,
      description: "Inspect this conversation's Taube sessions.",
      immediate: true,
    });
    if (
      (e.surface === "terminal" && e.isInteractive) ||
      e.surface === "desktop"
    )
      start($);
    return next(e);
  });
  on("session.attach", { surface: "desktop" }, async ($, e, next) => {
    start($);
    return next(e);
  });
  on("session.detach", { surface: "desktop" }, async ($, e, next) => {
    const result = await next(e);
    if (
      !(await $.session.surfaces()).some(
        (s) => s === "desktop" || s === "terminal",
      )
    )
      stop();
    return result;
  });
  on("session.load", async ($, e, next) => {
    const swap = {};
    binding = swap;
    generation++;
    clear("Loading sessions…");
    $.ui.invalidate("ui.render");
    try {
      return await next(e);
    } finally {
      if (binding === swap) {
        binding = undefined;
        ending = undefined;
        void refresh($, "bind");
      }
    }
  });
  on("session.end", ($, e, next) => {
    // A clear or resume keeps the worker and does not raise session.start again.
    if (e.reason === "clear" || e.reason === "resume") {
      generation++;
      ending = e.sessionId;
      clear("Loading sessions…");
      handoff?.cancel();
      if (!binding) probeHandoff($, generation);
      $.ui.invalidate("ui.render");
    } else stop();
    return next(e);
  });

  on("command.run", { command }, async ($) => {
    if (!timer)
      return {
        text: "Open Taube sessions in the terminal or local Desktop Code.",
        isTextDisplayOnly: true,
      };
    back();
    page = 0;
    const opened = await $.ui.open({
      id: pane,
      title: "Taube sessions",
      focus: true,
      closeOnEscape: true,
    });
    $.ui.invalidate("ui.render");
    return opened.isPlaced
      ? {}
      : {
          text: "The Taube pane is unavailable on this surface.",
          isTextDisplayOnly: true,
        };
  });
  on("ui.close", { id: pane }, (_, e, next) => {
    back();
    return next(e);
  });
  on(
    "ui.render",
    { component: "PromptHint", surface: ["terminal", "desktop"] },
    (_, e, next) => {
      if (!timer) return next(e);
      const summary = overview
        ? `Taube ${listRetry.failures ? "stale · " : ""}${overview.running}/${overview.total} running${overview.legacy ? " · legacy CLI" : ""}`
        : `Taube · ${notice}`;
      const props =
        e.surface === "terminal"
          ? {
              ...e.props,
              tail: [e.props.tail, summary].filter(Boolean).join(" · "),
            }
          : {
              ...e.props,
              hint: [e.props.hint, e.props.tail, summary]
                .filter(Boolean)
                .join(" · "),
            };
      return next({ ...e, props });
    },
  );

  on(
    "ui.render",
    { component: "Pane", surface: ["terminal", "desktop"], requestId: pane },
    ($, e) => {
      const ui = $.ui.resolve(e);
      const redraw = () => $.ui.invalidate("ui.render");
      const { Text } = ui;
      if (!overview) return <Text>{notice}</Text>;
      const stale = staleNotice(Text);
      const selected = overview.rows.find((s) => s.id === selection);
      return selected
        ? renderSession(ui, selected, stale, redraw, $)
        : renderSessionList(ui, overview, stale, redraw);
    },
  );
};
