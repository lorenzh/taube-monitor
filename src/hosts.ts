import { applyEvent, InvalidEventError } from "./events.ts";
import type { MonitorSession } from "./state/session.ts";
import {
  createSourceFrames,
  type SourceNotice,
  type SourceRevision,
} from "./taube/source-frames.ts";
import { isObject } from "./taube/values.ts";
import { safeArgument } from "./taube-cli.ts";
import { clean, clip, wrapText } from "./terminal-chrome.ts";

export function hostArgs(host?: string) {
  return host && host !== "local" ? ["--host", host] : [];
}

export function matchesHost(tag: unknown, host = "local") {
  return (tag === undefined ? "local" : tag) === host;
}

export function scopedId(host: string, id: string) {
  return JSON.stringify([host, id]);
}

export function scopeSession(host: string, session: MonitorSession) {
  return {
    ...session,
    host,
    rawId: session.id,
    id: scopedId(host, session.id),
    resumedFromSessionId:
      session.resumedFromSessionId &&
      scopedId(host, session.resumedFromSessionId),
  };
}

export type Host = {
  name: string;
  description?: string;
  labels?: string[];
  reachable?: boolean;
  compatible?: boolean | null;
  used?: number;
  free?: number | null;
  load?: number;
  memory?: number;
};

function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function parseHost(value: unknown): Host {
  if (
    !isObject(value) ||
    typeof value.name !== "string" ||
    !safeArgument(value.name) ||
    value.name === "auto"
  )
    throw new Error("Invalid configured host");
  if (
    typeof value.reachable !== "boolean" ||
    !(value.compatible === null || typeof value.compatible === "boolean")
  )
    throw new Error("Invalid host status");
  const status = isObject(value.status) ? value.status : {};
  const slots = isObject(status.slots) ? status.slots : {};
  return {
    name: value.name,
    description:
      typeof value.description === "string"
        ? clean(value.description)
        : undefined,
    labels: Array.isArray(value.labels)
      ? value.labels
          .filter((s): s is string => typeof s === "string")
          .map(clean)
      : [],
    reachable: value.reachable,
    compatible: value.compatible,
    used: number(slots.used),
    free: slots.free === null ? null : number(slots.free),
    load: number(status.loadPerCore),
    memory: number(status.freeMemoryBytes),
  };
}

export function parseHosts(output: string) {
  const value: unknown = JSON.parse(output);
  if (
    !isObject(value) ||
    value.schemaVersion !== 1 ||
    typeof value.checkedAt !== "string" ||
    !Array.isArray(value.hosts)
  )
    throw new Error("Invalid host discovery");
  const hosts = value.hosts.map(parseHost);
  const names = new Set(hosts.map((h) => h.name));
  if (!names.has("local") || names.size !== hosts.length)
    throw new Error("Invalid host list");
  return hosts;
}

export type HostView = Host & { fresh: boolean };

function stateLabel(
  value: boolean | null | undefined,
  yes: string,
  no: string,
  unknown: string,
) {
  if (value == null) return unknown;
  return value ? yes : no;
}

export function overviewLines(hosts: HostView[], width: number) {
  return hosts.flatMap((h) => {
    const reachable = stateLabel(
      h.reachable,
      "reachable",
      "unreachable",
      "reachability unknown",
    );
    const compatible = stateLabel(
      h.compatible,
      "compatible",
      "incompatible",
      "compatibility unknown",
    );
    const free = h.free === null ? "unbounded" : (h.free ?? "unknown");
    return [
      `${h.name} · ${reachable} · ${compatible} · watch ${h.fresh ? "fresh" : "stale"}`,
      [h.description, h.labels?.join(", ")].filter(Boolean).join(" · "),
      `Slots used ${h.used ?? "unknown"} · free ${free} · load/core ${h.load ?? "unknown"} · free memory (bytes) ${h.memory ?? "unknown"}`,
    ]
      .filter(Boolean)
      .flatMap((line) => wrapText(line, width).map((s) => clip(s, width)));
  });
}

type Event = Parameters<typeof applyEvent<MonitorSession>>[1];
type Source = {
  host: Host;
  rows: Map<string, MonitorSession>;
  fresh: boolean;
  controller?: AbortController;
  problem?: string;
};

export function reconnectWait(failures: number) {
  return Math.min(30, 2 ** failures) * 1000;
}

export class WatchStartError extends Error {}

export function createHostSources(
  watch: (name: string, signal: AbortSignal) => AsyncIterable<Event>,
  changed: (notice: SourceNotice) => void,
  wait: (ms: number, signal: AbortSignal) => Promise<void>,
  projected?: (revision: SourceRevision) => void,
) {
  const frames = createSourceFrames();
  const sources = new Map<string, Source>();
  const jobs = new Set<Promise<void>>();
  let started = false;
  async function consume(s: Source, signal: AbortSignal) {
    for await (const event of watch(s.host.name, signal)) {
      if (signal.aborted) return;
      if (event.type === "snapshot") {
        s.fresh = true;
        s.problem = undefined;
      }
      if (!s.fresh) continue;
      applyEvent(s.rows, event);
      const revision = frames.commit(s.host.name, s.rows.values());
      if (event.type === "snapshot") changed({ kind: "fresh", ...revision });
      else projected?.(revision);
    }
  }

  async function watchUntilEnd(s: Source, signal: AbortSignal) {
    try {
      await consume(s, signal);
      return "Taube watch ended";
    } catch (error) {
      if (error instanceof WatchStartError)
        return "Unable to start Taube watch. Check that taube is installed.";
      return error instanceof InvalidEventError
        ? `Taube watch stopped (invalid event on line ${error.lineNumber})`
        : "Unable to read Taube watch";
    }
  }

  async function follow(s: Source, signal: AbortSignal) {
    let failures = 0;
    while (!signal.aborted) {
      const problem = await watchUntilEnd(s, signal);
      if (s.fresh) failures = 0;
      if (signal.aborted) return;
      s.fresh = false;
      s.problem = problem;
      changed(frames.invalidate(s.host.name, "stale"));
      try {
        await wait(reconnectWait(failures++), signal);
      } catch {
        return;
      }
    }
  }

  function update(host: Host) {
    const s: Source = sources.get(host.name) ?? {
      host,
      rows: new Map(),
      fresh: false,
    };
    sources.set(host.name, s);
    s.host = host;
    if (host.reachable === false || host.compatible === false) {
      const running = s.controller !== undefined;
      s.controller?.abort();
      s.controller = undefined;
      s.fresh = false;
      if (running) changed(frames.invalidate(host.name, "retired"));
    } else if (!s.controller) {
      s.controller = new AbortController();
      const job = follow(s, s.controller.signal);
      jobs.add(job);
      void job.finally(() => jobs.delete(job));
    }
  }
  return {
    reconcile(hosts: Host[]) {
      if (!started) {
        started = true;
        changed({ kind: "reset", contextId: frames.contextId });
      }
      const names = new Set(hosts.map((h) => h.name));
      for (const [name, s] of sources)
        if (!names.has(name)) {
          s.controller?.abort();
          sources.delete(name);
          changed(frames.invalidate(name, "retired"));
        }
      hosts.forEach(update);
    },
    rows: () => [...sources.values()].flatMap((s) => [...s.rows.values()]),
    views: () =>
      [...sources.values()].map((s) => ({ ...s.host, fresh: s.fresh })),
    fresh: (host = "local") => sources.get(host)?.fresh === true,
    generation: (host = "local") => frames.epochFor(host),
    readSource: frames.readSource,
    isCurrentNotice: frames.isCurrentNotice,
    localProblem: () => sources.get("local")?.problem,
    async close() {
      for (const s of sources.values()) s.controller?.abort();
      frames.reset();
      await Promise.all(jobs);
    },
  };
}

export function createHostDiscovery(
  probe: (signal: AbortSignal) => Promise<Host[]>,
  reconcile: (hosts: Host[]) => void,
  signal: AbortSignal,
) {
  let pending: Promise<void> | undefined;
  function refresh() {
    pending ??= probe(signal)
      .then((hosts) => {
        if (!signal.aborted) reconcile(hosts);
      })
      .catch(() => {}) // Probe failure keeps the last complete configuration.
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }
  void refresh();
  const timer = setInterval(refresh, 15_000);
  return {
    refresh,
    async close() {
      clearInterval(timer);
      await pending;
    },
  };
}
