// The list and selected run use independent, optional workflow v1 watches.
import { setTimeout as delay } from "node:timers/promises";
import { reconnectWait } from "../hosts.ts";
import { byteLines } from "../shared/lines.ts";
import { spawnResolvedTaube } from "./process.ts";
import { resolveTaube } from "./resolve.ts";

type Options = {
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
  finished?: () => boolean;
  unavailable?: () => void;
};

async function watchOnce(
  args: string[],
  { env, signal }: Options,
  accept: (line: unknown) => void,
) {
  const child = spawnResolvedTaube(
    resolveTaube(env),
    ["workflow", "watch", ...args],
    {
      env,
      signal,
      stderr: "ignore",
    },
  );
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for await (const bytes of byteLines(child.stdout)) {
      if (signal.aborted) break;
      let line: unknown;
      try {
        line = JSON.parse(decoder.decode(bytes));
      } catch {
        continue;
      }
      accept(line);
    }
  } finally {
    // EOF can precede process exit. Reap this child before starting another.
    child.kill("SIGKILL");
    await child.exited;
  }
}

export async function followWorkflow(
  args: string[],
  options: Options,
  apply: (line: unknown) => boolean,
) {
  const { signal, finished, unavailable } = options;
  let supported = false;
  let failures = 0;
  while (!signal.aborted && (!supported || !finished?.())) {
    const started = Date.now();
    try {
      await watchOnce(args, options, (line) => {
        if (apply(line)) supported = true;
      });
    } catch {
      // A transport failure follows the same retry policy as EOF.
    }
    if (signal.aborted || (supported && finished?.())) return;
    unavailable?.();
    // An older CLI may reject the command or emit unrelated output.
    if (!supported) return;
    // A replay followed immediately by EOF must still increase the delay.
    if (Date.now() - started >= 30_000) failures = 0;
    await delay(reconnectWait(failures++), undefined, { signal }).catch(
      () => {},
    );
  }
}
