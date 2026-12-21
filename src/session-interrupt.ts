// "Interrupt and send": cancel the running turn of a run and start a message
// as its next turn with `taube sessions send --interrupt`.
import type { Key } from "node:readline";
import { hostArgs, matchesHost } from "./hosts.ts";
import type { MonitorSession } from "./state/session.ts";
import { isObject } from "./taube/values.ts";
import { runWithPrompt, safeArgument } from "./taube-cli.ts";
import { taubeCliEnv } from "./taube-home.ts";
import { oneLine } from "./terminal-chrome.ts";
import { scopeArgs, type WatchScope } from "./turns.ts";

export type InterruptActor = {
  // Null when Taube identifies the monitor only as a caller.
  dispatcher: string | null;
};
// "checking" until Taube has answered, undefined for an unidentified monitor.
export type ActorState = InterruptActor | "checking" | undefined;

// Mirrors currentDispatcher in lorenzh/taube src/session-cli.ts (31e85f5),
// which no command reports. It reads the Codex and Claude IDs as they are,
// also when they were inherited from a parent process.
function environmentDispatcher(env: NodeJS.ProcessEnv) {
  if (env.TAUBE_DISPATCHER?.trim()) return env.TAUBE_DISPATCHER;
  const codex = env.CODEX_THREAD_ID?.trim();
  const claude = env.CLAUDE_CODE_SESSION_ID?.trim();
  if (codex && !claude) return `codex:${codex}`;
  if (claude && !codex) return `claude:${claude}`;
  return null;
}

// Without a dispatcher, Taube accepts a detected caller as the actor. Ask it,
// because its detection ignores inherited signals.
async function detectsCaller(env: NodeJS.ProcessEnv, signal?: AbortSignal) {
  const run = await runWithPrompt(["surfaces", "--caller"], "", env, {
    timeout: 10_000,
    signal,
  });
  try {
    const value: unknown = JSON.parse(run?.stdout ?? "");
    return (
      isObject(value) &&
      isObject(value.caller) &&
      value.caller.source === "detected"
    );
  } catch {
    return false;
  }
}

// A detected caller needs one of these conversation IDs (detectCaller in
// lorenzh/taube src/caller.ts), so without one there is nothing to ask.
function hasCallerId(env: NodeJS.ProcessEnv) {
  return [
    env.CODEX_THREAD_ID,
    env.CLAUDE_CODE_SESSION_ID,
    env.GROK_SESSION_ID,
  ].some((id) => id?.trim());
}

// Who the monitor is when it interrupts. The watch scope does not decide it.
export function createInterruptActor(
  env: NodeJS.ProcessEnv,
  changed: () => void,
  signal?: AbortSignal,
): () => ActorState {
  const dispatcher = environmentDispatcher(env);
  let actor: ActorState = dispatcher === null ? undefined : { dispatcher };
  if (dispatcher === null && hasCallerId(env)) {
    actor = "checking";
    void detectsCaller(env, signal).then((detected) => {
      actor = detected ? { dispatcher: null } : undefined;
      changed();
    });
  }
  return () => actor;
}

export type InterruptPlan = {
  host?: string;
  masterGeneration?: string;
  rawId?: string;
  sessionId: string;
  // The recorded owner, or null when Taube recorded none.
  owner: string | null;
  // A foreign or missing owner needs --force.
  force: boolean;
};
export type InterruptAvailability = InterruptPlan | { reason: string };

export const unidentifiedActor =
  "Interrupt unavailable · set TAUBE_DISPATCHER to identify yourself";

function recordProblem(session: MonitorSession) {
  if (session.status === "queued") return "Interrupt available after start";
  if (["completed", "failed", "interrupted"].includes(session.status))
    return "Interrupt unavailable · no turn is running";
  if (session.status !== "running")
    return "Interrupt unavailable · unknown status";
  if (!session.acpSessionId)
    return "Interrupt unavailable · no ACP ID recorded";
  if (!safeArgument(session.rawId ?? session.id))
    return "Interrupt unavailable · invalid session record";
}

export function interruptAvailability(
  session: MonitorSession | undefined,
  actor: ActorState,
): InterruptAvailability {
  if (!session)
    return { reason: "Interrupt unavailable · no session selected" };
  const problem = recordProblem(session);
  if (problem) return { reason: problem };
  if (actor === "checking")
    return { reason: "Interrupt unavailable · still asking Taube who you are" };
  if (!actor) return { reason: unidentifiedActor };
  const owner = session.dispatcher ?? null;
  return {
    sessionId: session.id,
    ...(session.host && { host: session.host }),
    ...(session.masterGeneration && {
      masterGeneration: session.masterGeneration,
    }),
    ...(session.rawId && { rawId: session.rawId }),
    owner,
    force: owner === null || owner !== actor.dispatcher,
  };
}

export function ownershipText({ owner }: InterruptPlan) {
  return owner === null
    ? "no owner recorded – needs --force"
    : `owned by ${owner} – needs --force`;
}

export function interruptArgs(scope: WatchScope, plan: InterruptPlan) {
  return [
    "sessions",
    "send",
    plan.rawId ?? plan.sessionId,
    "--interrupt",
    // A run without an owner is in no dispatcher scope.
    ...(plan.owner === null
      ? ["--all", ...hostArgs(plan.host, plan.masterGeneration)]
      : scopeArgs({
          ...scope,
          host: plan.host,
          masterGeneration: plan.masterGeneration,
        })),
    ...(plan.force ? ["--force"] : []),
  ];
}

export type InterruptResult =
  | {
      status: "delivered" | "queued" | "forced_stop";
      sessionId: string;
      messageId: string;
    }
  | { error: string };

// Plain words for each Taube error code. Taube's own message follows.
const failures: Record<string, string> = {
  usage: "Taube rejected the interrupt command.",
  not_found: "Not interrupted: Taube did not find the session.",
  not_running: "Not interrupted: the run is not running.",
  not_owner: "Not interrupted: another dispatcher owns the run.",
  interrupt_pending: "Not sent: another interrupt is already pending.",
  unsupported: "Not sent: this run does not support interrupt.",
  outcome_unknown:
    "Delivery unknown: check the timeline before you send again.",
};

function receipt(value: Record<string, unknown>): InterruptResult | undefined {
  const { status, sessionId, messageId, code, message } = value;
  if (status === "error" && typeof code === "string") {
    const plain = failures[code] ?? `Interrupt failed (${code}).`;
    return {
      error: oneLine(
        `${plain} ${typeof message === "string" ? message : ""}`.trim(),
      ),
    };
  }
  if (typeof sessionId !== "string" || typeof messageId !== "string") return;
  if (status === "delivered" || status === "queued" || status === "forced_stop")
    return { status, sessionId, messageId };
}

// Every --interrupt result is one JSON line on stdout, whatever the exit code.
export function parseInterrupt(
  stdout: string,
  stderr: string,
  exit: number,
  host?: string,
): InterruptResult {
  try {
    const value: unknown = JSON.parse(stdout.trim());
    const result =
      isObject(value) && matchesHost(value.host, host)
        ? receipt(value)
        : undefined;
    if (result) return result;
  } catch {}
  if (/unknown option '--interrupt'/i.test(stderr))
    return {
      error:
        "Nothing was sent: this Taube CLI has no --interrupt. Use Taube 0.7.0 or later.",
    };
  return {
    error: oneLine(
      `${failures.outcome_unknown} Taube returned no result (exit ${exit}). ${stderr}`,
    ),
  };
}

export type InterruptRequest = (
  plan: InterruptPlan,
  prompt: string,
) => Promise<InterruptResult>;

export async function requestInterrupt(
  scope: WatchScope,
  plan: InterruptPlan,
  prompt: string,
  env = taubeCliEnv(),
): Promise<InterruptResult> {
  // Longer than Taube's grace period and cleanup together.
  const run = await runWithPrompt(interruptArgs(scope, plan), prompt, env, {
    timeout: 60_000,
  });
  if (!run) return { error: "Unable to start Taube." };
  return parseInterrupt(run.stdout, run.stderr, run.exit, plan.host);
}

type Step = "cancel" | "force";

function dialogText(plan: InterruptPlan, step: Step) {
  if (step === "cancel")
    return {
      title: "Interrupt running turn?",
      lines: [
        plan.rawId ?? plan.sessionId,
        "The running turn will be cancelled. Your message runs next.",
        ...(plan.force ? [ownershipText(plan)] : []),
      ],
      controls: "Enter Interrupt  Esc Back",
    };
  return {
    title: "Interrupt with --force?",
    lines: [
      plan.rawId ?? plan.sessionId,
      ownershipText(plan),
      plan.owner === null
        ? "Taube recorded no owner for this run."
        : "You are not the dispatcher that owns this run.",
    ],
    controls: "Enter Force  Esc Back",
  };
}

// One confirmation, and a second one when --force is needed. A key counts
// only after its dialog was drawn.
export function createInterruptConfirmation() {
  let pending: { plan: InterruptPlan; step: Step } | undefined;
  let shown = false;
  let pasting = false;

  function show(next: typeof pending) {
    pending = next;
    shown = false;
    pasting = false;
  }

  function confirm() {
    if (!pending || !shown) return;
    const { plan, step } = pending;
    if (step === "cancel" && plan.force) {
      show({ plan, step: "force" });
      return;
    }
    show(undefined);
    return plan;
  }

  return {
    open: (plan: InterruptPlan) => show({ plan, step: "cancel" }),
    close: () => show(undefined),
    get plan() {
      return pending?.plan;
    },
    get dialog() {
      return pending && dialogText(pending.plan, pending.step);
    },
    setShown(value: boolean) {
      shown = value;
    },
    // Returns the plan once every confirmation was given.
    key(key: Key) {
      // A pasted Return never confirms.
      if (key.name === "paste-start") pasting = true;
      else if (key.name === "paste-end") pasting = false;
      else if (pasting) return;
      else if (key.name === "escape") show(undefined);
      else if ((key.name === "return" || key.name === "enter") && !key.meta)
        return confirm();
    },
  };
}
