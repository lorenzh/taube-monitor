import { homedir } from "node:os";
import { resolve } from "node:path";
import { taubeCommand } from "./taube-cli.ts";

export function taubeHome(): string {
  const { LOSOFT_TAUBE_HOME, LOSOFT_TABE_HOME } = process.env;
  for (const path of [LOSOFT_TAUBE_HOME, LOSOFT_TABE_HOME]) {
    if (path?.trim()) return resolve(path);
  }
  return defaultTaubeHome();
}

export function defaultTaubeHome() {
  return resolve(homedir(), ".taube");
}

export function taubeCliEnv() {
  const env: NodeJS.ProcessEnv & { LOSOFT_TAUBE_HOME: string } = {
    ...process.env,
    LOSOFT_TAUBE_HOME: taubeHome(),
  };
  delete env.LOSOFT_TABE_HOME;
  return env;
}

function cliOutput(flag: string, env: ReturnType<typeof taubeCliEnv>) {
  try {
    const result = Bun.spawnSync(taubeCommand([flag], env), {
      env,
      stdin: "ignore",
      stderr: "ignore",
      timeout: 2000,
      killSignal: "SIGKILL",
      maxBuffer: 4096,
    });
    if (result.exitCode === 0) return result.stdout.toString();
  } catch {
    return undefined;
  }
}

export function cliSupportsCustomHome(env: ReturnType<typeof taubeCliEnv>) {
  const version = cliOutput("--version", env)?.trim();
  if (
    version &&
    /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)
  ) {
    const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
    // The first Taube release that reads LOSOFT_TAUBE_HOME is 0.1.9.
    if (major > 0 || minor > 1 || (minor === 1 && patch >= 9)) return true;
  }
  const reported = cliOutput("--print-home", env)?.replace(
    process.platform === "win32" ? /\r?\n$/ : /\n$/,
    "",
  );
  return reported === env.LOSOFT_TAUBE_HOME;
}
