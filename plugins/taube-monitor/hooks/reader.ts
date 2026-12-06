// A one-shot, scoped reader for hosts that cannot consume the monitor's streams.
import type { EngineInterface, SessionInfo } from "claude-code";

export type Session = {
  id: string;
  alias: string;
  target: string;
  status: string;
  cwd: string;
  model: string;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, limit = 100) {
  if (typeof value !== "string") return "";
  const clipped = value.slice(0, limit);
  return (
    clipped.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu, " ").trim() +
    (value.length > limit ? "…" : "")
  );
}

function status(value: unknown): value is string {
  return (
    value === "running" ||
    value === "completed" ||
    value === "failed" ||
    value === "interrupted"
  );
}

function validId(id: unknown): id is string {
  return typeof id === "string" && /^[\w.][\w.-]{0,127}$/.test(id);
}

type ReadHost = {
  session: Pick<EngineInterface["session"], "id" | "cwd">;
  env: Pick<EngineInterface["env"], "get">;
  process: Pick<EngineInterface["process"], "run">;
};

export class CustomHomeUnsupported extends Error {
  constructor() {
    super(
      "Taube could not verify the configured home. Use Taube 0.1.9 or later or a build with --print-home.",
    );
  }
}

// A rooted Windows path can still depend on the working drive. Only a
// drive-qualified or UNC path is independent of cwd on that host.
function needsCwd(path: string, platform: SessionInfo["platform"]) {
  if (platform === "windows")
    return !/^(?:[a-z]:[/\\]|[/\\]{2}[^/\\]+[/\\][^/\\]+)/i.test(path);
  if (platform === "linux" || platform === "macos" || platform === "wsl")
    return !path.startsWith("/");
  return true;
}

// Hook modules cannot import node:path. Resolve lexically like Taube so the
// home can be checked even when it does not exist yet.
function resolveHome(
  home: string,
  cwd: string | undefined,
  platform: SessionInfo["platform"],
) {
  const windows =
    platform === "windows" ||
    ((!platform || platform === "unknown") &&
      /^[a-z]:[/\\]|^\\\\/i.test(cwd ?? ""));
  let root = "/";
  let path = home;
  if (windows) {
    path = path.replaceAll("\\", "/");
    const current = cwd?.replaceAll("\\", "/") ?? "";
    const absolute = /^([a-z]:(?=\/)|\/\/[^/]+\/[^/]+(?=\/|$))/i;
    const ownRoot = path.match(absolute)?.[1];
    if (ownRoot) {
      root = `${ownRoot}/`;
      path = path.slice(ownRoot.length);
    } else {
      const currentRoot = current.match(absolute)?.[1];
      if (!currentRoot) return;
      const drive = path.match(/^[a-z]:/i)?.[0];
      // Another drive can have its own cwd inside the child environment.
      if (drive && drive.toLowerCase() !== currentRoot.toLowerCase()) return;
      root = `${drive ?? currentRoot}/`;
      if (!path.startsWith("/")) {
        path = `${current.slice(currentRoot.length)}/${path.slice(drive?.length ?? 0)}`;
      }
    }
  } else if (!path.startsWith("/")) {
    if (!cwd?.startsWith("/")) return;
    path = `${cwd}/${path}`;
  }
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  const result = root + parts.join("/");
  return windows ? result.replaceAll("/", "\\") : result;
}

export async function reader($: ReadHost, platform?: SessionInfo["platform"]) {
  const [id, preferred, legacy] = await Promise.all([
    $.session.id(),
    $.env.get("LOSOFT_TAUBE_HOME"),
    $.env.get("LOSOFT_TABE_HOME"),
  ]);
  const conversation = id?.trim();
  if (!conversation || conversation.includes("\0")) return;
  const dispatcher = `claude:${conversation}`;
  const callerFilter = [
    "--caller-harness",
    "claude",
    ...(conversation.startsWith("-")
      ? [`--caller-session-id=${conversation}`]
      : ["--caller-session-id", conversation]),
  ];
  const legacyFilter = ["--dispatcher", dispatcher];
  const home = preferred?.trim() ? preferred : legacy?.trim() ? legacy : "";
  // Taube resolves a relative home in the child's cwd. Pin that same cwd for
  // both reads, including it in the cache identity so /cd cannot reuse it.
  const env: Record<string, string> = { LOSOFT_TAUBE_HOME: home };
  // The host overlays env and has no per-child unset option. Use env -u
  // on hosts that provide it without changing Claude's own environment.
  const stripLegacy =
    legacy !== undefined &&
    (platform === "linux" || platform === "macos" || platform === "wsl");
  const taube = stripLegacy
    ? ["env", "-u", "LOSOFT_TABE_HOME", "taube"]
    : ["taube"];
  let relative = home !== "" && needsCwd(home, platform);
  if (!home) {
    // Leave selection of the default .taube folder to Taube's os.homedir().
    // Pin the environment it consults and include it in the scope comparison.
    if (platform !== "windows") {
      const base = await $.env.get("HOME");
      if (base !== undefined) {
        env.HOME = base;
        relative ||= needsCwd(base, platform);
      }
    }
    if (!platform || platform === "unknown" || platform === "windows") {
      const base = await $.env.get("USERPROFILE");
      if (base !== undefined) {
        env.USERPROFILE = base;
        relative ||= needsCwd(base, platform);
      }
    }
  }
  const cwd = relative || home ? await $.session.cwd() : undefined;
  if (relative && !cwd) return;

  const init = { env, timeoutMs: 2000, cwd };
  async function probe(flag: string) {
    const result = await $.process
      .run([...taube, flag], init)
      .catch(() => undefined);
    if (result?.exitCode === 0 && !result.isStdoutTruncated)
      return result.stdout;
  }
  async function checkHomeSupport() {
    const version = (await probe("--version"))?.trim();
    if (
      version &&
      /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)
    ) {
      const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
      // The first Taube release that reads LOSOFT_TAUBE_HOME is 0.1.9.
      if (major > 0 || minor > 1 || (minor === 1 && patch >= 9)) return;
    }
    if (home) {
      const expected = resolveHome(home, cwd, platform);
      const reported = (await probe("--print-home"))?.replace(
        platform === "windows" ? /\r?\n$/ : /\n$/,
        "",
      );
      if (expected !== undefined && reported === expected) return;
    }
    throw new CustomHomeUnsupported();
  }
  let homeSupport: Promise<void> | undefined;
  async function execute(args: string[]) {
    if (home || (legacy && !stripLegacy)) {
      homeSupport ??= checkHomeSupport();
      await homeSupport;
    }
    return $.process.run([...taube, "sessions", ...args], init);
  }
  function parse(result: Awaited<ReturnType<typeof execute>>): unknown {
    if (
      result.exitCode !== 0 ||
      result.isStdoutTruncated ||
      result.stdout.length > 1024 * 1024
    )
      throw new Error("Read unavailable");
    return JSON.parse(result.stdout);
  }

  function list(result: Awaited<ReturnType<typeof execute>>) {
    const data = parse(result);
    if (!record(data) || !Array.isArray(data.sessions))
      throw new Error("Invalid sessions");
    return data.sessions.filter(record);
  }
  function legacyMatch(session: Record<string, unknown>) {
    return (
      !Object.hasOwn(session, "caller") && session.dispatcher === dispatcher
    );
  }
  function callerMatch(session: Record<string, unknown>) {
    const caller = session.caller;
    return (
      legacyMatch(session) ||
      (record(caller) &&
        (caller.source === "detected" || caller.source === "provided") &&
        caller.host === "claude" &&
        caller.conversationId === conversation)
    );
  }

  let scopedSessions: ReturnType<typeof loadSessions> | undefined;
  async function loadSessions() {
    const result = await execute(["list", ...callerFilter]);
    const legacy =
      result.exitCode === 1 &&
      !result.isStderrTruncated &&
      !result.isStdoutTruncated &&
      !result.stdout.trim() &&
      /^taube: Unknown option '--caller-(?:harness|session-id)'\s*$/.test(
        result.stderr,
      );
    const sessions = legacy
      ? list(await execute(["list", ...legacyFilter]))
      : list(result);
    return { sessions, legacy };
  }

  return {
    conversation: id,
    scope: JSON.stringify([id, env, relative ? cwd : undefined]),
    async sessions() {
      scopedSessions = loadSessions();
      const { sessions, legacy } = await scopedSessions;
      let total = 0;
      let running = 0;
      const rows: Session[] = [];
      for (const s of sessions) {
        if (!(legacy ? legacyMatch(s) : callerMatch(s))) continue;
        if (!validId(s.id) || typeof s.status !== "string") continue;
        total++;
        if (s.status === "running") running++;
        if (rows.length >= 32) continue;
        const confirmed = record(s.selection) ? s.selection.confirmed : null;
        rows.push({
          id: s.id,
          alias: text(s.requestId, 60),
          status: text(s.status),
          target: text(s.target, 40),
          cwd: text(s.cwd),
          model: record(confirmed) ? text(confirmed.model) : "",
        });
      }
      return { rows, total, running, legacy };
    },
    async turns(id: string, legacy = false) {
      if (!validId(id)) throw new Error("Invalid session");
      if (legacy) {
        // Old CLIs authorize by dispatcher alone. Check the latest list for
        // this disclosure before asking the CLI for turns.
        scopedSessions ??= loadSessions();
        const current = await scopedSessions;
        legacy = current.legacy;
        const session = current.sessions.find(
          (s) => s.id === id && (!legacy || s.dispatcher === dispatcher),
        );
        if (!session || !(legacy ? legacyMatch(session) : callerMatch(session)))
          return;
      }
      const raw = await execute([
        "turns",
        id,
        ...(legacy ? legacyFilter : callerFilter),
      ]);
      let result: unknown;
      try {
        result = parse(raw);
      } catch (error) {
        if (error instanceof SyntaxError) return;
        throw error;
      }
      if (
        !record(result) ||
        result.sessionId !== id ||
        result.available !== true ||
        !Array.isArray(result.turns)
      )
        return;
      const first = Math.max(0, result.turns.length - 5);
      const turns = [];
      for (let i = first; i < result.turns.length; i++) {
        const t = result.turns[i];
        if (
          !record(t) ||
          typeof t.number !== "number" ||
          t.number !== i + 1 ||
          !status(t.status) ||
          typeof t.prompt !== "string" ||
          typeof t.response !== "string"
        )
          return;
        turns.push({
          number: t.number,
          status: t.status,
          prompt: text(t.prompt, 300),
          response: text(t.response, 600),
        });
      }
      return turns;
    },
  };
}

export type Reader = NonNullable<Awaited<ReturnType<typeof reader>>>;
