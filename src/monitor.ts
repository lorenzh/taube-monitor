import { constants } from "node:os";
import type { Key } from "node:readline";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { createSourceSelection } from "./app/source-selection.ts";
import {
  dialogBounds,
  dialogMouse,
  interruptConfirmation,
  overlayDialog,
  stopConfirmation,
} from "./dialog.ts";
import { applyEvent, readEvents } from "./events.ts";
import {
  createHostDiscovery,
  createHostSources,
  matchesHost,
  parseHosts,
  scopeSession,
  UnsupportedHostDiscovery,
  WatchStartError,
} from "./hosts.ts";
import {
  defaultBindings,
  keyId,
  loadSettingsDocument,
  MonitorConfigError,
} from "./monitor-config.ts";
import { createMonitorInput, type MonitorMouseEvent } from "./monitor-input.ts";
import {
  createInterruptActor,
  type InterruptRequest,
  interruptAvailability,
  requestInterrupt,
} from "./session-interrupt.ts";
import {
  createSessionReply,
  latestReplyRun,
  requestReply,
} from "./session-reply.ts";
import {
  createSessionStop,
  groupStopReason,
  latestStopRun,
  requestSessionStop,
  stopGroup,
} from "./session-stop.ts";
import { createSettingsEditor } from "./settings-editor.ts";
import type {
  MonitorSession,
  ReportedCost,
  Session,
  WorktreeChanges,
} from "./state/session.ts";
import { sampleWorkflows } from "./state/workflows.ts";
import { spawnResolvedTaube } from "./taube/process.ts";
import {
  recordedDelivery,
  recordedRepository,
  recordedRepositoryFailure,
} from "./taube/repository-delivery.ts";
import { resolveTaube } from "./taube/resolve.ts";
import type { SourceNotice } from "./taube/source-frames.ts";
import { isObject } from "./taube/values.ts";
import { workflowReader } from "./taube/workflow-detail.ts";
import { stopWorkflow, watchWorkflows } from "./taube/workflows.ts";
import {
  cliSupportsCustomHome,
  defaultTaubeHome,
  taubeCliEnv,
} from "./taube-home.ts";
import { clean, stripAnsi } from "./terminal-chrome.ts";
import { loadThemes, ThemeError, themeRenderer } from "./themes.ts";
import {
  createGroupReaders,
  createTurnReader,
  scopeArgs,
  type WatchScope,
} from "./turns.ts";

export type MonitorScope = WatchScope | { kind: "demo" };

export function watchArgs(scope: WatchScope) {
  return [
    "sessions",
    "watch",
    ...scopeArgs(scope),
    ...(scope.masterGeneration ? ["--output", "json"] : []),
  ];
}

function terminalText(value: unknown) {
  if (typeof value !== "string") return;
  // Strip terminal controls and directional overrides from session fields.
  const text = stripAnsi(value)
    .replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu, "")
    .trim();
  return text || undefined;
}

function timestamp(value: unknown) {
  const text = terminalText(value);
  return text !== undefined && Number.isFinite(Date.parse(text))
    ? text
    : undefined;
}

function activityTimestamp(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  )
    return;
  const date = new Date(value);
  if (Number.isFinite(date.getTime()) && date.toISOString() === value)
    return value;
}

function nonnegativeInteger(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return value;
}

function queueFields(record: Record<string, unknown>) {
  const slotWaitMs = isObject(record.timing)
    ? nonnegativeInteger(record.timing.slotWaitMs)
    : undefined;
  const position = isObject(record.queue)
    ? nonnegativeInteger(record.queue.position)
    : undefined;
  return {
    queuedAt: timestamp(record.queuedAt),
    runStartedAt:
      record.runStartedAt === null ? null : timestamp(record.runStartedAt),
    timing: slotWaitMs === undefined ? undefined : { slotWaitMs },
    queue: position === undefined ? undefined : { position },
  };
}

function worktreeChanges(value: unknown): WorktreeChanges | null {
  if (!isObject(value) || typeof value.exists !== "boolean") return null;
  return {
    exists: value.exists,
    merged: typeof value.merged === "boolean" ? value.merged : null,
    commits: nonnegativeInteger(value.commits) ?? null,
    files: nonnegativeInteger(value.files) ?? null,
    added: nonnegativeInteger(value.added) ?? null,
    removed: nonnegativeInteger(value.removed) ?? null,
    uncommitted: nonnegativeInteger(value.uncommitted) ?? null,
  };
}

function recordedWorktree(value: unknown): MonitorSession["worktree"] {
  if (!isObject(value)) return;
  const { path, branch, base, baseRef, dirtyAtStart, rootSessionId } = value;
  const changesSeq = nonnegativeInteger(value.changesSeq);
  if (
    typeof path !== "string" ||
    !path ||
    typeof branch !== "string" ||
    typeof base !== "string" ||
    !(baseRef === null || typeof baseRef === "string") ||
    typeof dirtyAtStart !== "boolean" ||
    typeof rootSessionId !== "string" ||
    changesSeq === undefined
  )
    return;
  const repository = recordedRepository(value.repository);
  const delivery = recordedDelivery(value.delivery);
  return {
    path,
    branch,
    base,
    baseRef,
    dirtyAtStart,
    rootSessionId,
    changesSeq,
    changes: worktreeChanges(value.changes),
    changesError: terminalText(value.changesError),
    ...(repository && { repository }),
    ...(delivery && { delivery }),
  };
}

// Taube 0.6.0 marks each member of a group dispatch. Older records have no group.
function recordedGroup(value: unknown): MonitorSession["group"] {
  if (!isObject(value)) return;
  const id = terminalText(value.id);
  const label = terminalText(value.label);
  const { index, size } = value;
  if (
    id === undefined ||
    label === undefined ||
    typeof index !== "number" ||
    !Number.isSafeInteger(index) ||
    index < 1 ||
    typeof size !== "number" ||
    !Number.isSafeInteger(size) ||
    size < 1
  )
    return;
  return { id, label, index, size };
}

// Taube 0.7.0 lists the turns of a run that an interrupt cancelled.
function recordedInterrupts(value: unknown): MonitorSession["interrupted"] {
  if (!Array.isArray(value)) return;
  const turns = value
    .filter(isObject)
    .map((entry) => ({ outcome: terminalText(entry.outcome) }));
  return turns.length ? turns : undefined;
}

function recordedSessionMode(value: unknown): MonitorSession["sessionMode"] {
  if (!isObject(value)) return;
  return {
    requested: terminalText(value.requested) ?? null,
    applied: terminalText(value.applied) ?? null,
  };
}

function selectionText(value: unknown) {
  return clean(terminalText(value) ?? "").trim() || undefined;
}

function reportedCost(value: unknown): ReportedCost | undefined {
  if (!isObject(value)) return;
  const { amount, currency } = value;
  if (
    typeof amount === "number" &&
    Number.isFinite(amount) &&
    amount >= 0 &&
    typeof currency === "string" &&
    currency === currency.trim() &&
    /^[\p{L}\p{N} ._-]{1,16}$/u.test(currency)
  )
    return { amount, currency };
}

function contextWindow(value: unknown): MonitorSession["contextWindow"] {
  if (!isObject(value)) return;
  const { used, size } = value;
  if (
    typeof used === "number" &&
    Number.isSafeInteger(used) &&
    used >= 0 &&
    typeof size === "number" &&
    Number.isSafeInteger(size) &&
    size > 0
  ) {
    const cost = reportedCost(value.cost);
    return cost ? { used, size, cost } : { used, size };
  }
}

function recordedCaller(value: unknown): MonitorSession["caller"] {
  if (!isObject(value)) return;
  const source = terminalText(value.source);
  if (source === "unknown") return { source };
  const host = terminalText(value.host);
  const conversationId = value.conversationId;
  if (
    host &&
    typeof conversationId === "string" &&
    terminalText(conversationId)
  )
    return { host, conversationId, source };
}

export function projectSession(
  session: Session,
  record: Record<string, unknown>,
): MonitorSession {
  const selection = isObject(record.selection) ? record.selection : {};
  const confirmed = isObject(selection.confirmed) ? selection.confirmed : {};
  const group = recordedGroup(record.group);
  // A queued member has no confirmed model yet. Its row shows the request.
  const requested =
    group && isObject(selection.requested) ? selection.requested : {};
  const confirmedModel = selectionText(confirmed.model);
  const model = selectionText(record.reportedModel) ?? confirmedModel;
  const details = {
    ...queueFields(record),
    acpSessionId: terminalText(record.acpSessionId),
    resumedFromSessionId:
      typeof record.resumedFromSessionId === "string"
        ? record.resumedFromSessionId
        : undefined,
    dispatcherProject: terminalText(record.dispatcherProject),
    dispatcherCwd: terminalText(record.dispatcherCwd),
    requestId: terminalText(record.requestId),
    dispatcher: terminalText(record.dispatcher),
    host: terminalText(record.host),
    originHostname: isObject(record.origin)
      ? terminalText(record.origin.hostname)
      : undefined,
    group,
    workflow:
      isObject(record.workflow) &&
      typeof record.workflow.runId === "string" &&
      typeof record.workflow.step === "string"
        ? { runId: record.workflow.runId, step: record.workflow.step }
        : undefined,
    caller: recordedCaller(record.caller),
    cwd: terminalText(record.cwd),
    worktree: recordedWorktree(record.worktree),
    repositoryFailureCode: recordedRepositoryFailure(record.failure),
    sessionMode: recordedSessionMode(record.sessionMode),
    permissionMode: terminalText(record.permissionMode),
    permissionPending: record.permissionPending === true ? true : undefined,
    interrupted: recordedInterrupts(record.interrupted),
    contextWindow: contextWindow(record.contextWindow),
    lastActivityAt: activityTimestamp(record.lastActivityAt),
    startedAt: timestamp(record.startedAt),
    finishedAt: timestamp(record.finishedAt),
    exitCode:
      typeof record.exitCode === "number" && Number.isInteger(record.exitCode)
        ? record.exitCode
        : undefined,
    model,
    confirmedModel:
      group || model !== confirmedModel ? confirmedModel : undefined,
    confirmedAt: timestamp(selection.confirmedAt),
    effort: selectionText(confirmed.effort),
    requestedModel: selectionText(requested.model),
    requestedEffort: selectionText(requested.effort),
  };
  return {
    ...session,
    ...Object.fromEntries(
      Object.entries(details).filter(([, value]) => value !== undefined),
    ),
  };
}

function sampleWorktree(name: string, rootSessionId: string) {
  return {
    path: `/work/catalog/.worktrees/${name}`,
    branch: `taube/${name}`,
    base: "a1b2c3d4e5f6",
    baseRef: "main",
    dirtyAtStart: false,
    rootSessionId,
    changesSeq: 1,
  };
}

type SampleMember = {
  label: string;
  target: string;
  status: string;
  model: string;
  effort: string;
  started?: number;
  finished?: number;
};

// Synthetic members of one group dispatch, as Taube records them.
function sampleGroup(name: string, members: SampleMember[], now: number) {
  return members.map((member, index) => {
    const id = `sample-${name}-${index + 1}`;
    const selection = { model: member.model, effort: member.effort };
    const queued = member.status === "queued";
    return {
      id,
      acpSessionId: queued ? undefined : `acp-${name}-${index + 1}`,
      requestId: `${name}.${member.label}`,
      group: { id: name, label: member.label, index: index + 1, size: 4 },
      dispatcherProject: "/demo/projects/catalog",
      dispatcherCwd: "/demo/projects/catalog",
      dispatcher: "local",
      cwd: "/work/catalog",
      caller: { host: "claude", conversationId: "sample-caller" },
      sessionMode: { requested: "accept-edits", applied: "accept-edits" },
      contextWindow: queued
        ? undefined
        : { used: [48200, 61000, 9400][index], size: 128000 },
      worktree: {
        ...sampleWorktree(`${name}.${member.label}`, id),
        changes: queued
          ? null
          : {
              exists: true,
              merged: false,
              commits: 0,
              files: [4, 2, 0][index],
              added: [38, 12, 0][index],
              removed: [12, 3, 0][index],
              uncommitted: [4, 2, 0][index],
            },
      },
      target: member.target,
      status: member.status,
      queuedAt: new Date(now - 185_000).toISOString(),
      queue: queued ? { position: 1 } : undefined,
      startedAt: new Date(now - (member.started ?? 185_000)).toISOString(),
      finishedAt:
        member.finished === undefined
          ? undefined
          : new Date(now - member.finished).toISOString(),
      exitCode: member.status === "failed" ? 1 : undefined,
      selection: queued
        ? { requested: selection }
        : { requested: selection, confirmed: selection },
    };
  });
}

function sampleGroups(now: number) {
  const parser = sampleGroup(
    "cmp-parser",
    [
      {
        label: "codex",
        target: "codex",
        status: "completed",
        model: "example-pro",
        effort: "high",
        finished: 54_000,
      },
      {
        label: "claude",
        target: "claude",
        status: "running",
        model: "example-live",
        effort: "medium",
      },
      {
        label: "grok",
        target: "grok",
        status: "failed",
        model: "example-mini",
        effort: "low",
        finished: 137_000,
      },
      {
        label: "claude-2",
        target: "claude",
        status: "queued",
        model: "example-live",
        effort: "high",
      },
    ],
    now,
  );
  const docs = sampleGroup(
    "cmp-docs",
    ["codex", "claude", "grok"].map((target) => ({
      label: target,
      target,
      status: "completed",
      model: "example-pro",
      effort: "medium",
      started: 4_800_000,
      finished: 4_520_000,
    })),
    now,
  ).map((member) => ({
    ...member,
    group: { ...member.group, size: 3 },
  }));
  return [
    ...parser,
    ...docs,
    ...["impl", "rounds#1.review", "rounds#1.fix", "rounds#2.review"].map(
      (step, i) => ({
        id: `sample-step-${i}`,
        acpSessionId: `acp-step-${i === 3 ? 1 : i}`,
        resumedFromSessionId: i === 3 ? "sample-step-1" : undefined,
        model: "example-live",
        effort: "medium",
        workflow: { runId: "demo-1", step },
        dispatcher: "demo-1",
        target: i % 2 ? "codex" : "claude",
        status: i === 3 ? "running" : "completed",
        startedAt: new Date(now - 252000 + i * 60000).toISOString(),
        finishedAt:
          i === 3
            ? undefined
            : new Date(now - 192000 + i * 60000).toISOString(),
      }),
    ),
  ];
}

export async function* sampleEvents(signal: AbortSignal) {
  const now = Date.now();
  const first = {
    id: "sample-01",
    acpSessionId: "acp-cat-01",
    caller: {
      host: "claude",
      conversationId: "sample-caller",
      source: "detected",
    },
    dispatcherProject: "/demo/projects/catalog",
    dispatcherCwd: "/demo/projects/catalog/tasks",
    requestId: "review-parser",
    cwd: "/work/catalog",
    worktree: {
      ...sampleWorktree("fix-parser", "sample-01"),
      changes: {
        exists: true,
        merged: false,
        files: 3,
        added: 24,
        removed: 6,
        commits: 1,
        uncommitted: 2,
      },
    },
    contextWindow: { used: 14336, size: 131072 },
    dispatcher: "local",
    target: "codex",
    status: "running",
    startedAt: new Date(now - 9_000).toISOString(),
    selection: { confirmed: { model: "example-model", effort: "medium" } },
  };
  const second = {
    id: "sample-02",
    acpSessionId: "acp-qa-02",
    dispatcherProject: "/demo/projects/qa",
    dispatcherCwd: "/demo/projects/qa/tasks",
    requestId: "test-suite",
    cwd: "/work/catalog-tests",
    dispatcher: "local",
    target: "claude",
    status: "running",
    startedAt: new Date(now - 4_000).toISOString(),
    // A synthetic caller-mode run that waits for a permission decision.
    permissionMode: "caller",
    permissionPending: true,
  };
  const previous = {
    id: "sample-03",
    acpSessionId: "acp-doc-03",
    dispatcherProject: "/demo/projects/docs",
    dispatcherCwd: "/demo/projects/docs/tasks",
    requestId: "readme-check",
    cwd: "/work/catalog-docs",
    worktree: {
      ...sampleWorktree("docs-pass", "sample-03"),
      dirtyAtStart: true,
      changes: {
        exists: true,
        merged: false,
        files: 5,
        added: 61,
        removed: 40,
        commits: 2,
        uncommitted: 0,
      },
    },
    dispatcher: "docs",
    target: "grok",
    status: "completed",
    startedAt: new Date(now - 90_000).toISOString(),
    finishedAt: new Date(now - 30_000).toISOString(),
    exitCode: 0,
  };
  const removed = {
    ...previous,
    id: "sample-04",
    acpSessionId: "acp-io-04",
    requestId: "refactor-io",
    finishedAt: new Date(now - 60_000).toISOString(),
    worktree: {
      ...sampleWorktree("refactor-io", "sample-04"),
      changes: {
        exists: false,
        merged: true,
        files: null,
        added: null,
        removed: null,
        commits: 2,
        uncommitted: null,
      },
    },
  };
  const revised = {
    ...first,
    worktree: {
      ...first.worktree,
      changesSeq: 2,
      changes: {
        ...first.worktree.changes,
        files: 4,
        added: 30,
        commits: 2,
        uncommitted: 0,
      },
    },
  };
  yield Buffer.from('{"type":"heartbeat"}\n');
  yield Buffer.from(
    `${JSON.stringify({ type: "snapshot", sessions: [first, second, previous, removed, ...sampleGroups(now)] })}\n`,
  );
  await delay(2_500, undefined, { signal });
  yield Buffer.from(
    `${JSON.stringify({ type: "status", session: revised })}\n`,
  );
  await delay(2_500, undefined, { signal });
  yield Buffer.from(
    `${JSON.stringify({
      type: "status",
      session: {
        ...revised,
        reportedModel: "example-live",
        status: "completed",
        finishedAt: new Date().toISOString(),
        exitCode: 0,
      },
    })}\n`,
  );
  await delay(2_500, undefined, { signal });
  yield Buffer.from(
    `${JSON.stringify({
      type: "status",
      session: {
        ...second,
        permissionPending: undefined,
        status: "failed",
        finishedAt: new Date().toISOString(),
        exitCode: 1,
      },
    })}\n`,
  );
}

const enableMouse = "\x1b[?1000h\x1b[?1006h";
const disableMouse = "\x1b[?1006l\x1b[?1000l";
const enterScreen = "\x1b[?1049h\x1b[?25l";
const staleWatch =
  "Sending unavailable · the Taube watch ended, so the run status may be out of date";
// Bracketed paste lets the reply input keep pasted newlines.
const enablePaste = "\x1b[?2004h";
const disablePaste = "\x1b[?2004l";
const leaveScreen = "\x1b[0m\x1b[?25h\x1b[?1049l";

function searchKey(text: string | undefined, key: Key) {
  if (key.ctrl || key.meta) return;
  if (key.name === "return" || key.name === "enter") return "enter";
  if (key.name === "backspace") return "backspace";
  if (text && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(text)) return `text:${text}`;
}

export function monitorKey(
  text: string | undefined,
  key: Key,
  searching: boolean,
  bindings = defaultBindings,
) {
  if (key.ctrl && key.name === "c") return "interrupt";
  // Readline marks a standalone Escape as a meta key.
  if (key.name === "escape") return "escape";

  if (searching) return searchKey(text, key);
  const id = keyId(text, key);
  if (!id) return;
  const bound = bindings.byKey.get(id);
  if (bound || !id.startsWith("Shift+")) return bound;
  return bindings.byKey.get(id.slice("Shift+".length));
}

type SettingsDocument = Awaited<ReturnType<typeof loadSettingsDocument>>;

function initialTheme(
  themes: Awaited<ReturnType<typeof loadThemes>>,
  name: string | undefined,
) {
  const renderer = themeRenderer(themes.get());
  if (!name) return { renderer };
  try {
    return { renderer: themeRenderer(themes.get(name)) };
  } catch (error) {
    if (!(error instanceof ThemeError)) throw error;
    return { renderer, problem: error.message };
  }
}

function isFunctionKey(key: Key, name: "f2" | "f3") {
  return key.name === name && !key.ctrl && !key.meta && !key.shift;
}

const liveLabels = {
  all: "Live · all dispatchers",
  mine: "Live · my sessions",
  dispatcher: "Live · selected dispatcher",
};

function canUseTaubeHome(
  scope: MonitorScope,
  env: ReturnType<typeof taubeCliEnv>,
) {
  return (
    scope.kind === "demo" ||
    env.LOSOFT_TAUBE_HOME === defaultTaubeHome() ||
    cliSupportsCustomHome(env)
  );
}

export async function runMonitor(
  scope: MonitorScope,
  document: SettingsDocument,
  presetOverride?: string,
) {
  const env = taubeCliEnv();
  if (!canUseTaubeHome(scope, env)) {
    return {
      code: 1,
      failure:
        "Taube could not verify the configured home. Use Taube 0.1.9 or later or a build with --print-home.",
    };
  }
  const { createDashboard } = await import("./dashboard.ts");
  const { stdin, stdout } = process;
  let themes = await loadThemes();
  const { renderer, problem: themeProblem } = initialTheme(
    themes,
    document.draft.theme,
  );
  let activeTheme = renderer;
  let drawTheme = activeTheme;
  const previewTheme = (name?: string) => {
    drawTheme = themeRenderer(themes.get(name));
  };
  const dashboard = createDashboard(document.options, (sequence) => {
    stdout.write(sequence);
  });
  let current = { options: document.options, draft: document.draft };
  let editor: ReturnType<typeof createSettingsEditor> | undefined;
  let editDocument: SettingsDocument | undefined;
  let settingsIO: Promise<void> | undefined;
  let editorBounds: ReturnType<typeof dialogBounds> | undefined;
  if (themeProblem) {
    editDocument = document;
    editor = createSettingsEditor(document.draft, themes.names, previewTheme);
    editor.error(themeProblem);
  }
  const sessions = new Map<string, MonitorSession>();
  let snapshot: MonitorSession[] | undefined;
  const abort = new AbortController();
  const wasRaw = stdin.isRaw;
  let entered = false;
  let source = "Connecting to Taube";
  let watchFailed = false;
  let discoveryProblem: string | undefined;
  let workflowWatch: Promise<void> | undefined;
  let discovery: ReturnType<typeof createHostDiscovery> | undefined;
  const live = createHostSources(
    (host, signal, masterGeneration) =>
      watchSource(
        { ...(scope as WatchScope), masterGeneration },
        env,
        host,
        signal,
      ),
    sourceChanged,
    (ms, signal) => delay(ms, undefined, { signal }),
    {
      projected: (revision) => {
        if (!selection.project(revision)) return;
        dashboard.setSourceStale(revision.host, false);
        publishSourceRows();
      },
      rediscover: () => void discovery?.refreshAfterCurrent(),
    },
  );
  const selection = createSourceSelection(live, live.isCurrentNotice);
  function sourceChanged(notice: SourceNotice) {
    if (!selection.accept(notice)) return;
    if (notice.kind === "reset") {
      turns.inspect(undefined);
      dashboard.resetSourceContext();
    } else dashboard.setSourceStale(notice.host, notice.kind !== "fresh");
    publishSourceRows();
  }

  function publishSourceRows() {
    snapshot = selection
      .rows()
      .map((row) => (live.fresh(row.host) ? row : { ...row, stale: true }));
    sessions.clear();
    for (const row of snapshot) sessions.set(row.id, row);
    updateSourceStatus();
    dashboard.updateSessions(snapshot);
    syncInspector();
    sessionStop.validate();
    redraw();
  }

  function updateSourceStatus() {
    const problem = live.localProblem();
    watchFailed = !!problem;
    const hosts = live.views();
    if (scope.kind !== "demo") {
      const staleNames = hosts
        .filter((h) => h.lost && h.name !== "local")
        .map((h) => h.name);
      source =
        problem ??
        (live.fresh() ? liveLabels[scope.kind] : "Connecting to Taube");
      if (discoveryProblem) source += ` · ${discoveryProblem}`;
      for (const name of staleNames)
        source += ` · connection lost · taube hosts connect ${name}`;
    }
    dashboard.setHosts(hosts);
  }
  function stale(run?: MonitorSession) {
    return (
      abort.signal.aborted ||
      (scope.kind !== "demo" && !selection.frame(run?.host ?? "local"))
    );
  }
  let drawPending: ReturnType<typeof setImmediate> | undefined;
  let exitStatus = 0;
  let failure: string | undefined;
  const { promise: quit, resolve: stop } = Promise.withResolvers<void>();
  const workflowDetails = workflowReader(
    scope.kind === "demo" ? [] : scopeArgs(scope),
    env,
    redraw,
  );
  const turns = createTurnReader(scope, redraw);
  const groupReaders = createGroupReaders(scope, redraw);
  function selectedRun(id: string) {
    const group = dashboard.inspectedWorkflow();
    if (group?.summary.id === id) return group.workflow;
  }
  async function requestStop(id: string) {
    const group = dashboard.inspectedGroup();
    if (scope.kind === "demo") return "failed" as const;
    const workflow = selectedRun(id);
    if (workflow) return stopWorkflow(workflow, env, abort.signal);
    if (group?.key !== id) {
      const run = sessions.get(id);
      if (!run || stale(run)) return "failed" as const;
      return requestSessionStop(
        { ...scope, host: run.host, masterGeneration: run.masterGeneration },
        run.rawId ?? run.id,
        env,
      );
    }
    try {
      const dispatcher = group.summary.dispatcher;
      if (!dispatcher) return "failed" as const;
      const generation = live.generation(group.summary.host);
      const message = await stopGroup(
        id,
        () => freshGroupSnapshot(dispatcher, env, group.summary, abort.signal),
        (owner, run) =>
          stale(group.summary) ||
          generation !== live.generation(group.summary.host)
            ? Promise.resolve("failed")
            : requestSessionStop(owner, run, env),
      );
      return { message };
    } catch {
      return { message: "Unable to refresh group." };
    }
  }
  const sessionStop = createSessionStop(
    () => {
      if (dashboard.isHelping() || dashboard.isSearching()) return;
      const workflow = dashboard.inspectedWorkflow();
      if (workflow) return workflow.summary;
      const group = dashboard.inspectedGroup();
      if (group)
        return stale(group.summary) || groupStopReason(group)
          ? undefined
          : group.summary;
      snapshot ??= [...sessions.values()];
      const selected = latestStopRun(dashboard.selectedSessionId(), snapshot);
      return stale(selected) ? undefined : selected;
    },
    scope.kind === "demo" ? undefined : requestStop,
    redraw,
  );
  function currentSnapshot() {
    snapshot ??= [...sessions.values()];
    return snapshot;
  }
  const actor = monitorActor(scope, env, redraw, abort.signal);
  const reply = createSessionReply({
    selected: () => dashboard.inspectedSession(),
    latest: () =>
      latestReplyRun(dashboard.inspectedSession(), currentSnapshot()),
    find: (id) => sessions.get(id),
    request: replyRequest(scope, env),
    stale: () => (stale(dashboard.inspectedSession()) ? staleWatch : undefined),
    // Read on each use: Taube may still be identifying the monitor.
    get actor() {
      return actor();
    },
    interrupt: interruptRequest(scope, env),
    redraw,
  });
  const stopControls = {
    canStop: (run: MonitorSession | undefined) =>
      !stale(run) && !groupDisabled(run) && sessionStop.canStop(run),
    message: (run: MonitorSession | undefined) =>
      reply.message(run) || groupDisabled(run) || sessionStop.message(run),
    canInterrupt: (run: MonitorSession | undefined) =>
      !stale(run) && !("reason" in interruptAvailability(run, actor())),
  };
  function groupDisabled(run?: MonitorSession) {
    const group = dashboard.inspectedGroup();
    return group && group.summary.id === run?.id
      ? groupStopReason(group)
      : undefined;
  }
  function syncInspector() {
    const run = dashboard.inspectedSession();
    const rows =
      scope.kind === "demo"
        ? currentSnapshot()
        : selection.frame(run?.host ?? "local")?.rows;
    turns.inspect(rows && !abort.signal.aborted ? run : undefined, rows);
  }

  // Draw the open interrupt confirmation over the frame.
  function interruptOverlay(frame: string) {
    const content = reply.confirmation;
    if (!content) return frame;
    const dialog = interruptConfirmation(
      frame,
      stdout.columns,
      stdout.rows,
      content,
    );
    reply.setShown(dialog.ready);
    return dialog.frame;
  }

  function redraw() {
    if (abort.signal.aborted || drawPending !== undefined) return;
    drawPending = setImmediate(() => {
      drawPending = undefined;
      try {
        snapshot ??= [...sessions.values()];
        dashboard.updateSessions(snapshot);
        workflowDetails.sync(dashboard.workflowStream());
        syncInspector();
        reply.validate();
        let frame = dashboard.render(
          snapshot,
          source,
          stdout.columns,
          stdout.rows,
          Date.now(),
          reply.transcript(turns.view),
          !editor && sessionStop.confirmation === undefined,
          stopControls,
          groupReaders.views(),
          reply.isOpen ? reply : undefined,
        );
        void groupReaders.sync(
          dashboard.groupReaders().filter(({ session }) => !stale(session)),
          snapshot,
        );
        if (editor) {
          editorBounds = dialogBounds(stdout.columns, stdout.rows, 68, 15);
          const dialog = editor.render(editorBounds.width, editorBounds.height);
          frame = overlayDialog(frame, dialog, editorBounds);
        } else {
          editorBounds = undefined;
        }
        sessionStop.validate();
        if (sessionStop.confirmation !== undefined) {
          const dialog = stopConfirmation(
            frame,
            stdout.columns,
            stdout.rows,
            dashboard.inspectedWorkflow()?.workflow?.runId ??
              dashboard.inspectedGroup()?.name ??
              sessions.get(sessionStop.confirmation)?.rawId ??
              sessionStop.confirmation,
            !!dashboard.inspectedGroup(),
          );
          frame = dialog.frame;
          sessionStop.setShown(dialog.ready);
        }
        frame = interruptOverlay(frame);
        stdout.write(
          `\x1b[H${drawTheme(frame).replace(/\r?\n/g, "\r\n")}\x1b[J`,
        );
      } catch {
        failure = "Unable to render monitor.";
        stop();
      }
    });
  }

  function openSettings() {
    editor = createSettingsEditor(current.draft, themes.names, previewTheme);
    editDocument = undefined;
    settingsIO = Promise.all([
      loadSettingsDocument(presetOverride),
      loadThemes(),
    ])
      .then(([loaded, catalog]) => {
        themes = catalog;
        editDocument = loaded;
        editor = createSettingsEditor(loaded.draft, themes.names, previewTheme);
        previewTheme(loaded.draft.theme);
      })
      .catch((error) => {
        editor?.error(
          error instanceof MonitorConfigError || error instanceof ThemeError
            ? error.message
            : "Unable to load settings.",
        );
      })
      .finally(() => {
        settingsIO = undefined;
        redraw();
      });
  }

  function applySavedSettings(
    saved: Pick<SettingsDocument, "draft" | "options">,
  ) {
    if (abort.signal.aborted) return;
    if (current.options.mouseEnabled !== saved.options.mouseEnabled)
      stdout.write(
        saved.options.mouseEnabled === false ? disableMouse : enableMouse,
      );
    activeTheme = drawTheme;
    current = saved;
    dashboard.configure(saved.options);
    editor = undefined;
    editDocument = undefined;
  }

  function edit(action: "save" | "cancel" | undefined) {
    if (action === "cancel") {
      drawTheme = activeTheme;
      editor = undefined;
      editDocument = undefined;
    } else if (action === "save" && editor && !editDocument) {
      editor.error("Unable to load settings. Reopen settings before saving.");
    } else if (action === "save" && editor && editDocument) {
      const draft = editor.draft();
      try {
        previewTheme(draft.theme);
      } catch (error) {
        editor.error(
          error instanceof Error ? error.message : "Unable to apply theme.",
        );
        redraw();
        return;
      }
      const changedPreset = draft.preset !== editDocument.draft.preset;
      settingsIO = editDocument
        .save(draft)
        .then((saved) => {
          if (changedPreset) presetOverride = undefined;
          applySavedSettings(saved);
        })
        .catch((error) => {
          editor?.error(
            error instanceof MonitorConfigError || error instanceof ThemeError
              ? error.message
              : "Unable to save settings.",
          );
        })
        .finally(() => {
          settingsIO = undefined;
          redraw();
        });
    }
    redraw();
  }

  function confirmationKey(
    text: string | undefined,
    key: Key,
    action: ReturnType<typeof monitorKey>,
  ) {
    const id = keyId(text, key);
    if (key.name === "escape") sessionStop.cancel();
    else if (id === "Enter") sessionStop.confirm();
    else if (action === "quit") stop();
    redraw();
  }

  function editorKey(text: string | undefined, key: Key) {
    const id = key.name === "escape" ? "Escape" : keyId(text, key);
    if (id) edit(editor?.key(id));
  }

  function dashboardKey(text: string | undefined, key: Key) {
    if (sessionStop.confirmation === undefined && isFunctionKey(key, "f2")) {
      openSettings();
      return;
    }
    const action = monitorKey(
      text,
      key,
      dashboard.isSearching(),
      current.options.bindings,
    );
    if (sessionStop.confirmation !== undefined) {
      confirmationKey(text, key, action);
      return;
    }
    reply.dismiss();
    if (actionKey(key, action)) redraw();
  }

  // Open the reply input for its actions. Returns whether the action was one.
  function openInput(action: ReturnType<typeof monitorKey>) {
    if (action !== "reply" && action !== "interruptReply") return false;
    if (!dashboard.isHelping())
      reply.open(action === "reply" ? "reply" : "interrupt");
    return true;
  }

  function workflowAction(action: ReturnType<typeof monitorKey>) {
    const detail = !dashboard.inspectedSession() && dashboard.workflowDetail();
    if (detail && !dashboard.isHelping() && action === "workflowValue") {
      workflowDetails.value(detail);
      return true;
    }
    if (detail && action === "workflowStop") {
      sessionStop.open();
      return true;
    }
    return !detail && openInput(action);
  }
  // Run a dashboard action. Returns whether the screen needs a redraw.
  function actionKey(key: Key, action: ReturnType<typeof monitorKey>) {
    if (workflowAction(action)) return true;
    if (isFunctionKey(key, "f3")) sessionStop.open();
    else if (action === "quit") {
      if (!dashboard.isHelping()) stop();
      return false;
    } else if (!action) return false;
    else {
      dashboard.key(action);
      syncInspector();
    }
    return true;
  }

  function onKey(text: string | undefined, key: Key) {
    try {
      if (key.ctrl && key.name === "c") {
        exitStatus = 130;
        stop();
        return;
      }
      if (settingsIO) return;
      if (editor) editorKey(text, key);
      // The open reply input takes every key except Ctrl+C.
      else if (reply.isOpen) {
        reply.key(text, key);
        redraw();
      } else dashboardKey(text, key);
    } catch {
      failure = "Unable to update monitor.";
      stop();
    }
  }

  function dashboardMouse(event: MonitorMouseEvent) {
    if (sessionStop.confirmation !== undefined) return;
    // While the reply input is open, only the wheel scrolls the timeline.
    if (reply.isOpen && event.kind === "click") return;
    const action = dashboard.mouse(event);
    if (action === "settings") {
      openSettings();
      return;
    }
    if (action === "stop") sessionStop.open();
    syncInspector();
    redraw();
  }

  function onMouse(event: MonitorMouseEvent) {
    try {
      if (settingsIO || current.options.mouseEnabled === false) return;
      if (editor) {
        const local = editorBounds && dialogMouse(event, editorBounds);
        if (local) edit(editor.mouse(local));
        return;
      }
      dashboardMouse(event);
    } catch {
      failure = "Unable to update monitor.";
      stop();
    }
  }

  const input = createMonitorInput(onKey, onMouse);

  function onSignal(signal: "SIGINT" | "SIGTERM" | "SIGHUP" | "SIGQUIT") {
    exitStatus = 128 + constants.signals[signal];
    stop();
  }

  function onTerminalError() {
    failure = "Monitor terminal disconnected.";
    stop();
  }

  async function playDemo() {
    try {
      for await (const event of readEvents(
        sampleEvents(abort.signal),
        projectSession,
        { unknownTypes: "skip" },
      )) {
        applyEvent(sessions, event);
        snapshot = undefined;
        redraw();
      }
      source = "Offline · playback finished";
      redraw();
    } catch {
      if (!abort.signal.aborted) {
        failure = "Unable to read sample sessions.";
        stop();
      }
    }
  }

  function onResize() {
    sessionStop.setShown(false);
    reply.setShown(false);
    redraw();
  }

  function startSource() {
    if (scope.kind === "demo") {
      source = "Offline · sample sessions";
      dashboard.setHosts([{ name: "local", fresh: true }]);
      dashboard.setWorkflows(sampleWorkflows(Date.now()));
      void playDemo();
      return;
    }
    live.reconcile([{ name: "local" }]);
    workflowWatch = watchWorkflows(
      scopeArgs(scope),
      env,
      abort.signal,
      (runs) => {
        dashboard.setWorkflows(runs);
        redraw();
      },
    );
    discovery = createHostDiscovery(
      (signal) => discoverHosts(env, signal),
      (hosts) => {
        discoveryProblem = undefined;
        live.reconcile(hosts);
        updateSourceStatus();
        redraw();
      },
      abort.signal,
      (error) => {
        if (error instanceof UnsupportedHostDiscovery) {
          discoveryProblem = error.message;
          live.reconcile([{ name: "local" }]);
        } else discoveryProblem = "Taube hosts --connected unavailable";
        updateSourceStatus();
        redraw();
      },
    );
  }

  function enterTerminal() {
    stdin.setRawMode(true);
    stdin.on("data", input.write);
    entered = true;
    stdout.write(
      enterScreen +
        enablePaste +
        (current.options.mouseEnabled === false ? "" : enableMouse),
    );
    stdin.resume();
  }

  function leaveTerminal() {
    if (entered)
      stdout.write(
        disablePaste +
          (current.options.mouseEnabled === false ? "" : disableMouse) +
          leaveScreen,
      );
  }

  function disconnectInput() {
    if (drawPending !== undefined) clearImmediate(drawPending);
    stdout.off("resize", onResize);
    stdin.off("data", input.write);
    input.close();
    stdin.pause();
  }

  const signals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;
  for (const signal of signals) process.on(signal, onSignal);
  stdin.on("error", onTerminalError);
  stdout.on("error", onTerminalError);
  stdout.on("resize", onResize);
  const ticker = setInterval(redraw, 1_000);
  try {
    enterTerminal();
    startSource();
    redraw();
    await quit;
  } finally {
    abort.abort();
    const turnsClosed = turns.close();
    clearInterval(ticker);
    disconnectInput();
    try {
      stdin.setRawMode(wasRaw);
    } finally {
      leaveTerminal();
      await Promise.all([turnsClosed, groupReaders.sync([], []), settingsIO]);
      await Promise.all([
        live.close(),
        discovery?.close(),
        workflowDetails.close(),
        workflowWatch,
      ]);
      for (const signal of signals) process.off(signal, onSignal);
      stdin.off("error", onTerminalError);
      stdout.off("error", onTerminalError);
    }
  }

  return { code: exitStatus || (failure || watchFailed ? 1 : 0), failure };
}

// The demo pretends to own its sample runs so the flow can be previewed.
function monitorActor(
  scope: MonitorScope,
  env: ReturnType<typeof taubeCliEnv>,
  changed: () => void,
  signal: AbortSignal,
) {
  return scope.kind === "demo"
    ? () => ({ dispatcher: "local" })
    : createInterruptActor(env, changed, signal);
}

function replyRequest(
  scope: MonitorScope,
  env: ReturnType<typeof taubeCliEnv>,
) {
  if (scope.kind === "demo") return;
  return (session: MonitorSession, prompt: string, deny: boolean) =>
    requestReply(session, prompt, deny, env);
}

function interruptRequest(
  scope: MonitorScope,
  env: ReturnType<typeof taubeCliEnv>,
): InterruptRequest | undefined {
  if (scope.kind === "demo") return;
  return (plan, prompt) => requestInterrupt(scope, plan, prompt, env);
}

async function stopWatcher(watcher: ReturnType<typeof spawnWatch>) {
  watcher.kill();
  // Bound shutdown if the watcher ignores SIGTERM.
  const escalation = setTimeout(() => watcher.kill("SIGKILL"), 250);
  try {
    await watcher.exited;
  } catch (cause) {
    if (watcher.pid !== undefined) throw cause;
    // Node reports a missing interpreter asynchronously, after spawn returns.
    throw new WatchStartError("Taube watch failed to launch", { cause });
  } finally {
    clearTimeout(escalation);
  }
}

function spawnWatch(scope: WatchScope, env: ReturnType<typeof taubeCliEnv>) {
  try {
    return spawnResolvedTaube(resolveTaube(env), watchArgs(scope), {
      env,
      stderr: "ignore",
    });
  } catch (cause) {
    throw new WatchStartError("Taube watch failed to launch", { cause });
  }
}

export async function discoverHosts(
  env: ReturnType<typeof taubeCliEnv>,
  signal: AbortSignal,
) {
  const child = spawnResolvedTaube(
    resolveTaube(env),
    ["hosts", "--connected", "--json"],
    {
      env,
      stderr: "ignore",
      signal,
      timeout: 10000,
    },
  );
  const [output, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error("Host discovery failed");
  return parseHosts(output);
}

export async function* sourceEvents(
  input: AsyncIterable<Uint8Array>,
  host: string,
  masterGeneration?: string,
) {
  yield* readEvents(
    input,
    (session, record) => {
      if (record.host !== undefined && !matchesHost(record.host, host))
        throw new Error("Conflicting session host");
      return scopeSession(host, {
        ...projectSession(session, record),
        ...(masterGeneration && { masterGeneration }),
      });
    },
    { host, unknownTypes: "skip" },
  );
}

export async function* watchSource(
  scope: WatchScope,
  env: ReturnType<typeof taubeCliEnv>,
  host: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const watcher = spawnWatch({ ...scope, host }, env);
  const kill = () => watcher.kill("SIGKILL");
  signal.addEventListener("abort", kill, { once: true });
  try {
    yield* sourceEvents(watcher.stdout, host, scope.masterGeneration);
  } finally {
    signal.removeEventListener("abort", kill);
    await stopWatcher(watcher);
  }
}

async function freshGroupSnapshot(
  dispatcher: string,
  env: ReturnType<typeof taubeCliEnv>,
  { host = "local", masterGeneration }: MonitorSession,
  signal: AbortSignal,
) {
  const scope = {
    kind: "dispatcher" as const,
    id: dispatcher,
    host,
    masterGeneration,
  };
  const input = masterGeneration
    ? remoteGroupSnapshot(scope, env, signal)
    : watchSource(
        scope,
        env,
        host,
        AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      );
  for await (const event of input)
    if (event.type === "snapshot") return event.sessions;
  throw new Error("Missing session snapshot");
}

// Check membership before stopping a group without opening a second watch.
async function* remoteGroupSnapshot(
  scope: WatchScope & { host: string },
  env: ReturnType<typeof taubeCliEnv>,
  signal: AbortSignal,
) {
  const child = spawnResolvedTaube(
    resolveTaube(env),
    ["sessions", "list", ...scopeArgs(scope), "--output", "json"],
    { env, signal, timeout: 10000, stderr: "ignore" },
  );
  const [text, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error("Unable to list group sessions");
  const result = JSON.parse(text);
  // List emits one formatted JSON object. Reuse the watch snapshot validator.
  const snapshot = Buffer.from(JSON.stringify({ ...result, type: "snapshot" }));
  yield* sourceEvents(
    Readable.from([snapshot]),
    scope.host,
    scope.masterGeneration,
  );
}
