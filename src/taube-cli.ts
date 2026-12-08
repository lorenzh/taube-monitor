import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, relative, resolve } from "node:path";
import { clean } from "./terminal-chrome.ts";

const require = createRequire(import.meta.url);

function externalTaube(path: string, entry: string, shimDirectory: string) {
  // npm exec prepends its dependency shims to PATH, ahead of the caller's CLI.
  for (const directory of path.split(delimiter)) {
    const binary = Bun.which("taube", { PATH: directory });
    if (!binary) continue;
    if (
      process.platform === "win32" &&
      relative(shimDirectory, dirname(binary)) === ""
    )
      continue;
    if (relative(entry, realpathSync(binary)) !== "") return binary;
  }
}

export function taubeCommand(args: string[], env: NodeJS.ProcessEnv) {
  const pathKey =
    process.platform === "win32"
      ? Object.keys(env).find((key) => key.toUpperCase() === "PATH")
      : "PATH";
  const path = pathKey === undefined ? "" : (env[pathKey] ?? "");

  let manifest: string;
  try {
    manifest = require.resolve("@losoft/taube/package.json");
  } catch (error) {
    // A source checkout can still use an external CLI without the npm package.
    const binary = Bun.which("taube", { PATH: path });
    if (binary && (error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND")
      return [binary, ...args];
    throw error;
  }

  const { bin } = require(manifest) as { bin: { taube: string } };
  const entry = resolve(dirname(manifest), bin.taube);
  const shimDirectory = resolve(dirname(manifest), "../../.bin");

  const binary = externalTaube(path, entry, shimDirectory);
  if (binary) return [binary, ...args];
  return [Bun.which("node", { PATH: path }) ?? "node", entry, ...args];
}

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
  timeout: number,
  signal?: AbortSignal,
) {
  let child: ReturnType<typeof Bun.spawn<"pipe", "pipe", "pipe">>;
  try {
    child = Bun.spawn(taubeCommand(args, env), {
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      timeout,
      killSignal: "SIGKILL",
      signal,
    });
  } catch {
    return;
  }
  try {
    child.stdin.write(prompt);
    await child.stdin.end();
  } catch {
    // The exit status and diagnostic explain an early exit.
  }
  const [exit, stdout, stderr] = await Promise.all([
    child.exited,
    readText(child.stdout),
    readText(child.stderr),
  ]);
  return { exit, stdout, stderr };
}
