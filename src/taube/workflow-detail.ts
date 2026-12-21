import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import type { WorkflowDetail } from "../state/workflow-detail.ts";
import { clean, clip } from "../terminal-chrome.ts";
import { spawnResolvedTaube } from "./process.ts";
import { resolveTaube } from "./resolve.ts";
import { isObject } from "./values.ts";
import { applyDetailLine } from "./workflow-projection.ts";

async function watch(
  detail: WorkflowDetail,
  scope: string[],
  options: { signal: AbortSignal; env: NodeJS.ProcessEnv },
  redraw: () => void,
) {
  const { signal, env } = options;
  try {
    const child = spawnResolvedTaube(
      resolveTaube(env),
      ["workflow", "watch", "--id", detail.run.runId, ...scope],
      { env, signal, stderr: "ignore" },
    );
    try {
      for await (const line of createInterface({
        input: Readable.from(child.stdout),
        crlfDelay: Infinity,
      })) {
        if (signal.aborted) return;
        if (!line.trim()) continue;
        applyDetailLine(detail, JSON.parse(line));
        redraw();
      }
      if ((await child.exited) !== 0 || detail.run.status === "running")
        throw Error();
    } finally {
      child.kill("SIGKILL");
      await child.exited;
    }
  } catch {
    if (!signal.aborted) {
      detail.notice = "Workflow stream unavailable";
      redraw();
    }
  }
}

async function loadValue(
  detail: WorkflowDetail,
  path: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  if (detail.run.demo) return "Sample value · 3 items";
  const child = spawnResolvedTaube(
    resolveTaube(env),
    ["workflow", "status", detail.run.runId, "--values"],
    { signal, env, timeout: 10000, stderr: "ignore" },
  );
  try {
    let bytes = 0;
    const chunks: Uint8Array[] = [];
    for await (const chunk of child.stdout) {
      bytes += chunk.length;
      if (bytes > 4 * 1024 * 1024) return "Value response too large";
      chunks.push(chunk);
    }
    if ((await child.exited) !== 0) return;
    const result = JSON.parse(Buffer.concat(chunks).toString());
    if (
      result.runId !== detail.run.runId ||
      !isObject(result.values) ||
      !Object.hasOwn(result.values, path)
    )
      return;
    if (detail.run.epoch !== undefined && result.epoch !== detail.run.epoch)
      return;
    return clip(clean(JSON.stringify(result.values[path]).slice(0, 1024)), 400);
  } finally {
    child.kill("SIGKILL");
    await child.exited;
  }
}

export function workflowReader(
  scope: string[],
  env: NodeJS.ProcessEnv,
  redraw: () => void,
) {
  let active: WorkflowDetail | undefined;
  let controller = new AbortController();
  const jobs = new Set<Promise<void>>();
  function track(job: Promise<void>) {
    jobs.add(job);
    void job.finally(() => jobs.delete(job));
  }
  function sync(detail?: WorkflowDetail) {
    if (active === detail) return;
    controller.abort();
    active = detail;
    controller = new AbortController();
    if (detail && !detail.run.demo)
      track(watch(detail, scope, { signal: controller.signal, env }, redraw));
  }
  async function preview(detail: WorkflowDetail, path: string) {
    const request = { path, preview: "Loading value…" };
    detail.value = request;
    const result = await loadValue(detail, path, env, controller.signal).catch(
      () => undefined,
    );
    if (detail === active && detail.value === request) {
      request.preview = result ?? "Value unavailable";
      redraw();
    }
  }
  return {
    sync,
    close() {
      sync();
      return Promise.all(jobs);
    },
    value(detail: WorkflowDetail) {
      sync(detail);
      const path = detail.selected;
      if (
        !path ||
        !["loop", "spread", "transform"].includes(
          detail.steps.get(path)?.kind ?? "",
        )
      )
        return;
      if (detail.value?.path === path) detail.value = undefined;
      else track(preview(detail, path));
    },
  };
}
