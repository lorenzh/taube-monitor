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
  const [id, override, codex, preferred, legacy] = await Promise.all([
    $.session.id(),
    $.env.get("TAUBE_DISPATCHER"),
    $.env.get("CODEX_THREAD_ID"),
    $.env.get("LOSOFT_TAUBE_HOME"),
    $.env.get("LOSOFT_TABE_HOME"),
  ]);
  if (!id?.trim()) return;
  const dispatcher = override?.trim()
    ? override
    : !codex?.trim()
      ? `claude:${id.trim()}`
      : undefined;
  if (!dispatcher || dispatcher.includes("\0")) return;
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

  const filter = dispatcher.startsWith("-")
    ? [`--dispatcher=${dispatcher}`]
    : ["--dispatcher", dispatcher];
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
  async function read(args: string[]): Promise<unknown> {
    if (home || (legacy && !stripLegacy)) {
      homeSupport ??= checkHomeSupport();
      await homeSupport;
    }
    const result = await $.process.run(
      [...taube, "sessions", ...args, ...filter],
      init,
    );
    if (
      result.exitCode !== 0 ||
      result.isStdoutTruncated ||
      result.stdout.length > 1024 * 1024
    )
      throw new Error("Read unavailable");
    return JSON.parse(result.stdout);
  }

  return {
    conversation: id,
    scope: JSON.stringify([id, dispatcher, env, relative ? cwd : undefined]),
    async sessions() {
      const result = await read(["list"]);
      if (!record(result) || !Array.isArray(result.sessions))
        throw new Error("Invalid sessions");
      let total = 0;
      let running = 0;
      const rows: Session[] = [];
      for (const s of result.sessions) {
        if (!record(s) || s.dispatcher !== dispatcher) continue;
        if (!validId(s.id) || !status(s.status)) continue;
        total++;
        if (s.status === "running") running++;
        if (rows.length >= 32) continue;
        const confirmed = record(s.selection) ? s.selection.confirmed : null;
        rows.push({
          id: s.id,
          alias: text(s.requestId, 60),
          status: s.status,
          target: text(s.target, 40),
          cwd: text(s.cwd),
          model: record(confirmed) ? text(confirmed.model) : "",
        });
      }
      return { rows, total, running };
    },
    async turns(id: string) {
      if (!validId(id)) throw new Error("Invalid session");
      const result = await read(["turns", id]).catch((error: unknown) => {
        if (error instanceof SyntaxError) return;
        throw error;
      });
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
