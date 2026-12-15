// Execution never looks up a command. Both paths use the exact resolved prefix.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { constants } from "node:os";
import { Readable } from "node:stream";
import type { ResolvedTaube } from "./resolve.ts";

type Options = {
  env: NodeJS.ProcessEnv;
  timeout?: number;
  signal?: AbortSignal;
  prompt?: string;
  stderr?: "ignore" | "pipe";
};

function completion(child: ChildProcess, { signal, timeout }: Options) {
  const exited = new Promise<number>((resolve, reject) => {
    const cancel = () => child.kill("SIGKILL");
    // Node's spawn timeout is cleared on exit. A failed launch emits close
    // without exit, so own the deadline here and clear it in both cases.
    const timer = timeout ? setTimeout(cancel, timeout) : undefined;
    signal?.addEventListener("abort", cancel, { once: true });
    child.once("error", reject);
    child.once("close", (code, termination) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      resolve(code ?? (termination ? 128 + constants.signals[termination] : 1));
    });
  });
  // Readers consume stdout before awaiting exit. A launch error can arrive first.
  void exited.catch(() => {});
  return exited;
}

function stream(pipe: Readable | null) {
  if (!pipe)
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        controller.close();
      },
    });
  return Readable.toWeb(pipe) as unknown as ReadableStream<
    Uint8Array<ArrayBuffer>
  >;
}

export function spawnResolvedTaube(
  target: ResolvedTaube,
  args: readonly string[],
  options: Options,
) {
  const { env, signal, prompt, stderr } = options;
  signal?.throwIfAborted();
  const child = spawn(target.executable, [...target.argvPrefix, ...args], {
    env,
    stdio: [prompt === undefined ? "ignore" : "pipe", "pipe", stderr ?? "pipe"],
    windowsHide: true,
  });
  const exited = completion(child, options);
  // A command may exit before reading the prompt. Its status and stderr win.
  child.stdin?.on("error", () => {});
  child.stdin?.end(prompt);
  return {
    pid: child.pid,
    stdout: stream(child.stdout),
    stderr: stream(child.stderr),
    exited,
    get exitCode() {
      return child.exitCode;
    },
    get signalCode() {
      return child.signalCode;
    },
    kill(signal?: NodeJS.Signals) {
      child.kill(signal);
    },
    unref() {
      child.unref();
    },
  };
}

export function spawnResolvedTaubeSync(
  target: ResolvedTaube,
  args: readonly string[],
  options: Pick<Options, "env" | "timeout">,
) {
  const result = spawnSync(target.executable, [...target.argvPrefix, ...args], {
    ...options,
    stdio: ["ignore", "pipe", "ignore"],
    killSignal: "SIGKILL",
    maxBuffer: 4096,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  return result;
}
