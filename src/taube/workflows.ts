// Optional local workflow v1 stream. Older Taube versions can reject this
// command without affecting the independent session watch.
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import type { WorkflowRun } from "../state/workflows.ts";
import { runWithPrompt, safeArgument } from "../taube-cli.ts";
import { clean } from "../terminal-chrome.ts";
import { spawnResolvedTaube } from "./process.ts";
import { resolveTaube } from "./resolve.ts";
import { isObject } from "./values.ts";

export function text(value: unknown) {
  return typeof value === "string"
    ? clean(value).trim() || undefined
    : undefined;
}
export function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}
function currentProgress(value: unknown) {
  if (!isObject(value)) return;
  const { round, spread } = value;
  if (
    isObject(round) &&
    count(round.n) !== undefined &&
    count(round.max) !== undefined
  )
    return `round ${round.n}/${round.max}`;
  if (
    isObject(spread) &&
    count(spread.done) !== undefined &&
    count(spread.total) !== undefined
  )
    return `${text(value.path) ?? "spread"} ${spread.done}/${spread.total}`;
  return text(value.path);
}
function progress(run: WorkflowRun, current: unknown) {
  const { dispatches: n, maxDispatches: max, limit } = run;
  if (limit)
    return `limit ${limit}${limit === "maxDispatches" && max !== undefined ? ` ${max}` : ""}`;
  const total = `${n} dispatch${n === 1 ? "" : "es"}`;
  if (run.status !== "running") return total;
  return [currentProgress(current), max === undefined ? total : `${n}/${max}`]
    .filter(Boolean)
    .join(" · ");
}
function failure(error: unknown) {
  if (isObject(error))
    return {
      failedPath: text(error.path),
      error: [text(error.code), text(error.message)]
        .filter(Boolean)
        .join(" · "),
    };
}
export function parseRun(value: unknown) {
  if (!isObject(value) || !isObject(value.workflow) || !isObject(value.totals))
    return;
  const { runId, workflow, observedHarnesses } = value;
  const status = text(value.status),
    startedAt = text(value.startedAt);
  if (
    typeof runId !== "string" ||
    !safeArgument(runId) ||
    !status ||
    !startedAt
  )
    return;
  const run: WorkflowRun = {
    runId,
    name:
      text(workflow.name) ??
      text(workflow.file)?.split(/[\\/]/).at(-1) ??
      runId,
    status,
    startedAt,
    dispatcher: text(value.ownerDispatcher) ?? text(value.dispatcher) ?? "",
    cwd: text(value.cwd),
    finishedAt: text(value.finishedAt),
    limit: text(value.limit),
    currentStep: isObject(value.current) ? text(value.current.path) : undefined,
    dispatches: count(value.totals.dispatches) ?? 0,
    maxDispatches: count(value.maxDispatches),
    concurrency: count(value.concurrency),
    epoch: count(value.journalEpoch),
    file: text(workflow.file),
    callerHost: isObject(value.caller) ? text(value.caller.host) : undefined,
    runTimeout: count(value.runTimeout),
    retries: count(value.totals.retries),
    corrections: count(value.totals.schemaRetries),
    ms: count(value.totals.ms),
    ...failure(value.error),
    harnesses: Array.isArray(observedHarnesses)
      ? observedHarnesses.flatMap((h) => text(h) ?? [])
      : [],
    progress: "",
  };
  run.progress = progress(run, value.current);
  return run;
}

export function applyWorkflowLine(
  runs: Map<string, WorkflowRun>,
  line: unknown,
) {
  if (!isObject(line) || line.version !== 1) return false;
  if (line.type === "snapshot" && Array.isArray(line.runs)) {
    const next = line.runs.map(parseRun);
    if (next.includes(undefined)) return false;
    runs.clear();
    for (const run of next) if (run) runs.set(run.runId, run);
    return true;
  }
  if (line.type === "removed" && typeof line.runId === "string")
    return runs.delete(line.runId);
  const run = line.type === "run" && parseRun(line.run);
  if (!run) return false;
  runs.set(run.runId, run);
  return true;
}

export async function watchWorkflows(
  scope: string[],
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  update: (runs: WorkflowRun[]) => void,
) {
  const runs = new Map<string, WorkflowRun>();
  try {
    const child = spawnResolvedTaube(
      resolveTaube(env),
      ["workflow", "watch", ...scope],
      { env, signal, stderr: "ignore" },
    );
    try {
      const lines = createInterface({
        input: Readable.from(child.stdout),
        crlfDelay: Infinity,
      });
      for await (const line of lines) {
        if (signal.aborted) break;
        if (line.trim() && applyWorkflowLine(runs, JSON.parse(line)))
          update([...runs.values()]);
      }
    } finally {
      child.kill("SIGKILL");
      await child.exited;
    }
  } catch {
    // No workflow protocol or unreadable stream. Keep the local sessions.
  } finally {
    if (!signal.aborted && runs.size) update([]);
  }
}

export async function stopWorkflow(
  run: WorkflowRun,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  const epoch = run.epoch ? ["--epoch", String(run.epoch)] : [];
  const result = await runWithPrompt(
    ["workflow", "stop", run.runId, ...epoch],
    "",
    env,
    { timeout: 10000, signal },
  );
  if (result?.exit === 0) {
    try {
      if (JSON.parse(result.stdout)?.stopping === true)
        return "accepted" as const;
    } catch {}
  }
  return "failed" as const;
}
