import { constants } from "node:os";
import type { Key } from "node:readline";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import type { MonitorSession } from "./dashboard.ts";
import {
  dialogBounds,
  dialogMouse,
  overlayDialog,
  stopConfirmation,
} from "./dialog.ts";
import {
  applyEvent,
  InvalidEventError,
  isObject,
  readEvents,
  type Session,
} from "./events.ts";
import {
  defaultBindings,
  keyId,
  loadSettingsDocument,
  MonitorConfigError,
} from "./monitor-config.ts";
import { createMonitorInput } from "./monitor-input.ts";
import {
  createSessionStop,
  latestStopRun,
  requestSessionStop,
} from "./session-stop.ts";
import { createSettingsEditor } from "./settings-editor.ts";
import { taubeCommand } from "./taube-cli.ts";
import {
  cliSupportsCustomHome,
  defaultTaubeHome,
  taubeCliEnv,
} from "./taube-home.ts";
import { clean } from "./terminal-chrome.ts";
import { loadThemes, ThemeError, themeRenderer } from "./themes.ts";
import { createTurnReader, scopeArgs, type WatchScope } from "./turns.ts";

export type MonitorScope = WatchScope | { kind: "demo" };

export function watchArgs(scope: WatchScope) {
  return ["sessions", "watch", ...scopeArgs(scope)];
}

function terminalText(value: unknown) {
  if (typeof value !== "string") return;
  // Strip terminal controls and directional overrides from session fields.
  const text = Bun.stripANSI(value)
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

function selectionText(value: unknown) {
  return clean(terminalText(value) ?? "").trim() || undefined;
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
  )
    return { used, size };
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
  const confirmedModel = selectionText(confirmed.model);
  const model = selectionText(record.reportedModel) ?? confirmedModel;
  const details = {
    acpSessionId: terminalText(record.acpSessionId),
    resumedFromSessionId:
      typeof record.resumedFromSessionId === "string"
        ? record.resumedFromSessionId
        : undefined,
    dispatcherProject: terminalText(record.dispatcherProject),
    dispatcherCwd: terminalText(record.dispatcherCwd),
    requestId: terminalText(record.requestId),
    dispatcher: terminalText(record.dispatcher),
    caller: recordedCaller(record.caller),
    cwd: terminalText(record.cwd),
    contextWindow: contextWindow(record.contextWindow),
    startedAt: timestamp(record.startedAt),
    finishedAt: timestamp(record.finishedAt),
    exitCode:
      typeof record.exitCode === "number" && Number.isInteger(record.exitCode)
        ? record.exitCode
        : undefined,
    model,
    confirmedModel: model !== confirmedModel ? confirmedModel : undefined,
    confirmedAt: timestamp(selection.confirmedAt),
    effort: selectionText(confirmed.effort),
  };
  return {
    ...session,
    ...Object.fromEntries(
      Object.entries(details).filter(([, value]) => value !== undefined),
    ),
  };
}

async function* sampleEvents(signal: AbortSignal) {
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
  };
  const previous = {
    id: "sample-03",
    acpSessionId: "acp-doc-03",
    dispatcherProject: "/demo/projects/docs",
    dispatcherCwd: "/demo/projects/docs/tasks",
    requestId: "readme-check",
    cwd: "/work/catalog-docs",
    dispatcher: "docs",
    target: "grok",
    status: "completed",
    startedAt: new Date(now - 90_000).toISOString(),
    finishedAt: new Date(now - 30_000).toISOString(),
    exitCode: 0,
  };
  yield Buffer.from('{"type":"heartbeat"}\n');
  yield Buffer.from(
    `${JSON.stringify({ type: "snapshot", sessions: [first, second, previous] })}\n`,
  );
  await delay(2_500, undefined, { signal });
  yield Buffer.from(
    `${JSON.stringify({
      type: "status",
      session: {
        ...first,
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
const leaveScreen = "\x1b[0m\x1b[?25h\x1b[?1049l";
export function monitorKey(
  text: string | undefined,
  key: Key,
  searching: boolean,
  bindings = defaultBindings,
) {
  if (key.ctrl && key.name === "c") return "interrupt";
  // Readline marks a standalone Escape as a meta key.
  if (key.name === "escape") return "escape";

  if (searching) {
    if (key.ctrl || key.meta) return;
    if (key.name === "return" || key.name === "enter") return "enter";
    if (key.name === "backspace") return "backspace";
    if (text && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(text)) {
      return `text:${text}`;
    }
    return;
  }
  const id = keyId(text, key);
  if (!id) return;
  const bound = bindings.byKey.get(id);
  if (bound || !id.startsWith("Shift+")) return bound;
  return bindings.byKey.get(id.slice("Shift+".length));
}

type SettingsDocument = Awaited<ReturnType<typeof loadSettingsDocument>>;

export async function runMonitor(
  scope: MonitorScope,
  document: SettingsDocument,
  presetOverride?: string,
) {
  const env = taubeCliEnv();
  if (
    scope.kind !== "demo" &&
    env.LOSOFT_TAUBE_HOME !== defaultTaubeHome() &&
    !cliSupportsCustomHome(env)
  ) {
    console.error(
      "Taube could not verify the configured home. Use Taube 0.1.9 or later or a build with --print-home.",
    );
    return 1;
  }
  const { createDashboard } = await import("./dashboard.ts");
  const { stdin, stdout } = process;
  let themes = await loadThemes();
  let activeTheme = themeRenderer(themes.get());
  let themeProblem: string | undefined;
  if (document.draft.theme) {
    try {
      activeTheme = themeRenderer(themes.get(document.draft.theme));
    } catch (error) {
      if (!(error instanceof ThemeError)) throw error;
      themeProblem = error.message;
    }
  }
  let drawTheme = activeTheme;
  const previewTheme = (name?: string) => {
    drawTheme = themeRenderer(themes.get(name));
  };
  const dashboard = createDashboard(document.options);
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
  let child: ReturnType<typeof spawnWatch> | undefined;
  let stream: Readable | undefined;
  let drawPending: ReturnType<typeof setImmediate> | undefined;
  let exitStatus = 0;
  let failure: string | undefined;
  const { promise: quit, resolve: stop } = Promise.withResolvers<void>();
  const turns = createTurnReader(scope, redraw);
  const sessionStop = createSessionStop(
    () => {
      if (watchFailed || dashboard.isHelping() || dashboard.isSearching())
        return;
      snapshot ??= [...sessions.values()];
      return latestStopRun(dashboard.selectedSessionId(), snapshot);
    },
    scope.kind === "demo"
      ? undefined
      : (id) => requestSessionStop(scope, id, env),
    redraw,
  );
  const stopControls = {
    canStop: (run: MonitorSession | undefined) =>
      !watchFailed && sessionStop.canStop(run),
    message: sessionStop.message,
  };
  function syncInspector() {
    const id = dashboard.inspectedSessionId();
    snapshot ??= [...sessions.values()];
    turns.inspect(id === undefined ? undefined : sessions.get(id), snapshot);
  }

  function redraw() {
    if (abort.signal.aborted || drawPending !== undefined) return;
    drawPending = setImmediate(() => {
      drawPending = undefined;
      try {
        snapshot ??= [...sessions.values()];
        let frame = dashboard.render(
          snapshot,
          source,
          stdout.columns,
          stdout.rows,
          Date.now(),
          turns.view,
          !editor && sessionStop.confirmation === undefined,
          stopControls,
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
            sessionStop.confirmation,
          );
          frame = dialog.frame;
          sessionStop.setShown(dialog.ready);
        }
        syncInspector();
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

  function onKey(text: string | undefined, key: Key) {
    try {
      if (key.ctrl && key.name === "c") {
        exitStatus = 130;
        stop();
        return;
      }
      if (settingsIO) return;
      if (editor) {
        const id = key.name === "escape" ? "Escape" : keyId(text, key);
        if (id) edit(editor.key(id));
        return;
      }
      if (
        sessionStop.confirmation === undefined &&
        key.name === "f2" &&
        !key.ctrl &&
        !key.meta &&
        !key.shift
      ) {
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
        const id = keyId(text, key);
        if (key.name === "escape") sessionStop.cancel();
        else if (id === "Enter") sessionStop.confirm();
        else if (action === "quit") stop();
        redraw();
      } else if (key.name === "f3" && !key.ctrl && !key.meta && !key.shift) {
        sessionStop.open();
        redraw();
      } else if (action === "quit") {
        if (!dashboard.isHelping()) stop();
      } else if (action) {
        dashboard.key(action);
        syncInspector();
        redraw();
      }
    } catch {
      failure = "Unable to update monitor.";
      stop();
    }
  }

  const input = createMonitorInput(onKey, (event) => {
    try {
      if (settingsIO || current.options.mouseEnabled === false) return;
      if (editor) {
        const local = editorBounds && dialogMouse(event, editorBounds);
        if (local) edit(editor.mouse(local));
      } else if (sessionStop.confirmation === undefined) {
        const action = dashboard.mouse(event);
        if (action === "settings") openSettings();
        else {
          if (action === "stop") sessionStop.open();
          syncInspector();
          redraw();
        }
      }
    } catch {
      failure = "Unable to update monitor.";
      stop();
    }
  });

  function onSignal(signal: "SIGINT" | "SIGTERM" | "SIGHUP" | "SIGQUIT") {
    exitStatus = 128 + constants.signals[signal];
    stop();
  }

  function onTerminalError() {
    failure = "Monitor terminal disconnected.";
    stop();
  }

  async function consume(input: AsyncIterable<Uint8Array>, liveLabel?: string) {
    try {
      for await (const event of readEvents(input, projectSession, {
        unknownTypes: "skip",
      })) {
        if (abort.signal.aborted) return;
        applyEvent(sessions, event);
        snapshot = undefined;
        sessionStop.validate();
        if (liveLabel && !watchFailed) source = liveLabel;
        redraw();
      }
      if (abort.signal.aborted) return;
      if (liveLabel) {
        source = "Taube watch ended";
        watchFailed = true;
      } else {
        source = "Offline · playback finished";
      }
    } catch (error) {
      if (abort.signal.aborted) return;
      source =
        error instanceof InvalidEventError
          ? `Taube watch stopped (invalid event on line ${error.lineNumber})`
          : "Unable to read Taube watch";
      watchFailed = true;
      child?.kill();
    }
    sessionStop.validate();
    redraw();
  }

  function onResize() {
    sessionStop.setShown(false);
    redraw();
  }

  const signals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;
  for (const signal of signals) process.on(signal, onSignal);
  stdin.on("error", onTerminalError);
  stdout.on("error", onTerminalError);
  stdout.on("resize", onResize);
  const ticker = setInterval(redraw, 1_000);
  try {
    stdin.setRawMode(true);
    stdin.on("data", input.write);
    entered = true;
    stdout.write(
      enterScreen + (current.options.mouseEnabled === false ? "" : enableMouse),
    );
    stdin.resume();

    if (scope.kind === "demo") {
      source = "Offline · sample sessions";
      void consume(sampleEvents(abort.signal));
    } else {
      try {
        child = spawnWatch(scope, env);
        // Bun's subprocess stream type omits its Bun-specific helper methods.
        stream = Readable.fromWeb(
          child.stdout as unknown as Parameters<typeof Readable.fromWeb>[0],
        );
        const liveLabel =
          scope.kind === "all"
            ? "Live · all dispatchers"
            : scope.kind === "mine"
              ? "Live · my sessions"
              : "Live · selected dispatcher";
        void child.exited.then(() => {
          if (abort.signal.aborted || watchFailed) return;
          source = "Taube watch ended";
          watchFailed = true;
          sessionStop.validate();
          redraw();
        });
        void consume(stream, liveLabel);
      } catch {
        failure = "Unable to start Taube watch. Check that taube is installed.";
        stop();
      }
    }
    redraw();
    await quit;
  } finally {
    abort.abort();
    const turnsClosed = turns.close();
    clearInterval(ticker);
    if (drawPending !== undefined) clearImmediate(drawPending);
    stdout.off("resize", onResize);
    stdin.off("data", input.write);
    input.close();
    stdin.pause();
    try {
      stdin.setRawMode(wasRaw);
    } finally {
      if (entered)
        stdout.write(
          (current.options.mouseEnabled === false ? "" : disableMouse) +
            leaveScreen,
        );
      await Promise.all([turnsClosed, settingsIO]);
      if (child) {
        const watcher = child;
        stream?.destroy();
        if (watcher.exitCode === null && watcher.signalCode === null) {
          watcher.kill();
          // Bound shutdown if the watcher ignores SIGTERM.
          const escalation = setTimeout(() => watcher.kill("SIGKILL"), 250);
          try {
            await watcher.exited;
          } finally {
            clearTimeout(escalation);
          }
        }
      }
      for (const signal of signals) process.off(signal, onSignal);
      stdin.off("error", onTerminalError);
      stdout.off("error", onTerminalError);
    }
  }

  if (failure) console.error(failure);
  return exitStatus || (failure || watchFailed ? 1 : 0);
}

function spawnWatch(scope: WatchScope, env: ReturnType<typeof taubeCliEnv>) {
  return Bun.spawn(taubeCommand(watchArgs(scope), env), {
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
}
