import { spawnResolvedTaube } from "./taube/process.ts";
import { resolveTaube } from "./taube/resolve.ts";
import { clean } from "./terminal-chrome.ts";

// A recorded value that is safe to pass as one command argument.
export function safeArgument(value: string) {
  return (
    value.length > 0 &&
    !value.startsWith("-") &&
    value.trim() === value &&
    clean(value) === value
  );
}

async function readText(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream)
    if (text.length < 16_384) text += decoder.decode(chunk, { stream: true });
  return text;
}

// Run one Taube command with the prompt on stdin. Returns undefined when the
// command cannot start.
export async function runWithPrompt(
  args: string[],
  prompt: string,
  env: NodeJS.ProcessEnv,
  { timeout, signal }: { timeout: number; signal?: AbortSignal },
) {
  try {
    const child = spawnResolvedTaube(resolveTaube(env), args, {
      env,
      prompt,
      timeout,
      signal,
    });
    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      readText(child.stdout),
      readText(child.stderr),
    ]);
    return { exit, stdout, stderr };
  } catch {
    return;
  }
}
