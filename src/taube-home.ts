import { homedir } from "node:os";
import { resolve } from "node:path";

export function taubeHome(): string {
  const { LOSOFT_TAUBE_HOME, LOSOFT_TABE_HOME } = process.env;
  for (const path of [LOSOFT_TAUBE_HOME, LOSOFT_TABE_HOME]) {
    if (path?.trim()) return resolve(path);
  }
  return resolve(homedir(), ".taube");
}

export function taubeCliEnv() {
  const home = taubeHome();
  return { ...process.env, LOSOFT_TAUBE_HOME: home, LOSOFT_TABE_HOME: home };
}
