import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Compare extracted copies. Publish the original tarball.
export function normalizePayload(root: string) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && /^README(?:\..*)?$/i.test(entry.name)) {
      rmSync(join(root, entry.name));
    }
  }
  const path = join(root, "package.json");
  const pkg = JSON.parse(readFileSync(path, "utf8"));
  for (const key of ["version", "devDependencies", "packageManager", "files"]) {
    delete pkg[key];
  }
  const hooks = ["preinstall", "install", "postinstall"];
  const installScripts = Object.entries(pkg.scripts ?? {}).filter(([name]) =>
    hooks.includes(name),
  );
  delete pkg.scripts;
  if (installScripts.length) pkg.scripts = Object.fromEntries(installScripts);
  writeFileSync(path, JSON.stringify(pkg));
}

if (import.meta.main) normalizePayload(process.argv[2]);
