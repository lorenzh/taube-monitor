// Ratchet for the legacy Biome exception lists: `biome.json` may only lose
// entries, and every removal goes together with its line in the baseline
// `test/fixtures/biome-exceptions.txt` (docs/development/code-structure.md).
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const root = join(import.meta.dir, "..");
const baselinePath = "test/fixtures/biome-exceptions.txt";

type Override = {
  includes?: string[];
  linter?: { rules?: Record<string, Record<string, unknown>> };
};
type Config = {
  overrides?: Override[];
  plugins?: { path: string; includes?: string[] }[];
};

// Exceptions by design, as `rule<TAB>glob`; they are not legacy and never
// appear in the baseline. Globs are not checked for existence.
const byDesign = new Set([
  "noConsole\tsrc/cli.ts",
  "noConsole\tsrc/app/**",
  "no-terminal-write\tsrc/cli.ts",
  "no-terminal-write\tsrc/app/**",
]);

function isOff(value: unknown): boolean {
  if (value === "off") return true;
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { level?: unknown }).level === "off"
  );
}

function offRules(override: Override): string[] {
  const groups = Object.values(override.linter?.rules ?? {});
  return groups.flatMap((group) =>
    Object.entries(group)
      .filter(([, value]) => isOff(value))
      .map(([rule]) => rule),
  );
}

function pluginEntries(plugin: { path: string; includes?: string[] }) {
  const rule = basename(plugin.path, ".grit");
  return (plugin.includes ?? [])
    .filter((path) => path.startsWith("!"))
    .map((path) => `${rule}\t${path.slice(1)}`);
}

/** Every `rule<TAB>path` that switches a rule off, minus the by-design ones. */
function legacyEntries(config: Config): string[] {
  const fromOverrides = (config.overrides ?? []).flatMap((override) =>
    offRules(override).flatMap((rule) =>
      (override.includes ?? []).map((path) => `${rule}\t${path}`),
    ),
  );
  const fromPlugins = (config.plugins ?? []).flatMap(pluginEntries);
  return [...fromOverrides, ...fromPlugins]
    .filter((entry) => !byDesign.has(entry))
    .sort();
}

function describe(entry: string): string {
  const [rule, path] = entry.split("\t");
  return `${rule} for ${path}`;
}

/** Messages for every difference between the config and the baseline. */
function compare(
  actual: string[],
  baseline: string[],
  exists: (path: string) => boolean,
): string[] {
  const problems: string[] = [];
  for (const entry of actual) {
    if (!baseline.includes(entry)) {
      problems.push(
        `biome.json adds an exception: ${describe(entry)}. Change the code instead of excepting it from the rule.`,
      );
    }
  }
  for (const entry of baseline) {
    const path = entry.split("\t")[1] ?? "";
    if (path.includes("*")) {
      problems.push(`${baselinePath} holds a glob: ${describe(entry)}.`);
    } else if (!actual.includes(entry)) {
      problems.push(
        `${baselinePath} still lists ${describe(entry)}, which biome.json no longer excepts. Delete that line in the same change.`,
      );
    } else if (!exists(path)) {
      problems.push(
        `${baselinePath} lists ${describe(entry)} but the file is gone. Remove the exception and the line.`,
      );
    }
  }
  return problems;
}

function readBaseline(): string[] {
  const text = readFileSync(join(root, baselinePath), "utf8");
  return text.split("\n").filter((line) => line !== "");
}

const synthetic: Config = {
  overrides: [
    {
      includes: ["src/a.ts", "src/b.ts"],
      linter: { rules: { complexity: { useMaxParams: "off" } } },
    },
    {
      includes: ["src/cli.ts", "src/app/**"],
      linter: { rules: { suspicious: { noConsole: "off" } } },
    },
  ],
  plugins: [
    {
      path: "./biome-plugins/no-terminal-write.grit",
      includes: ["src/**", "!src/cli.ts", "!src/app/**"],
    },
  ],
};
const present = () => true;

test("the Biome exceptions match the committed baseline", () => {
  const config = JSON.parse(
    readFileSync(join(root, "biome.json"), "utf8"),
  ) as Config;
  const problems = compare(legacyEntries(config), readBaseline(), (path) =>
    existsSync(join(root, path)),
  );
  expect(problems).toEqual([]);
});

test("the baseline is bytewise sorted, unique and holds no glob", () => {
  const lines = readBaseline();
  const sorted = [...lines].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  expect(lines).toEqual(sorted);
  expect(new Set(lines).size).toBe(lines.length);
  expect(lines.filter((line) => line.includes("*"))).toEqual([]);
  expect(lines.filter((line) => line.split("\t").length !== 2)).toEqual([]);
});

test("by-design exceptions are not legacy entries", () => {
  expect(legacyEntries(synthetic)).toEqual([
    "useMaxParams\tsrc/a.ts",
    "useMaxParams\tsrc/b.ts",
  ]);
});

test("a file added to an override fails and names the rule and the file", () => {
  const baseline = ["useMaxParams\tsrc/a.ts"];
  const problems = compare(legacyEntries(synthetic), baseline, present);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("useMaxParams");
  expect(problems[0]).toContain("src/b.ts");
  expect(problems[0]).toContain("Change the code");
});

test("a new off override fails and names the rule and the file", () => {
  const config: Config = {
    overrides: [
      ...(synthetic.overrides ?? []),
      {
        includes: ["src/c.ts"],
        linter: { rules: { style: { noNestedTernary: { level: "off" } } } },
      },
    ],
    plugins: synthetic.plugins,
  };
  const baseline = ["useMaxParams\tsrc/a.ts", "useMaxParams\tsrc/b.ts"];
  const problems = compare(legacyEntries(config), baseline, present);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("noNestedTernary");
  expect(problems[0]).toContain("src/c.ts");
});

test("a new plugin exclusion fails", () => {
  const config: Config = {
    plugins: [
      {
        path: "./biome-plugins/no-terminal-write.grit",
        includes: ["src/**", "!src/cli.ts", "!src/app/**", "!src/d.ts"],
      },
    ],
  };
  const problems = compare(legacyEntries(config), [], present);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("no-terminal-write");
  expect(problems[0]).toContain("src/d.ts");
});

test("removing an entry together with its baseline line passes", () => {
  const config: Config = {
    overrides: [
      {
        includes: ["src/a.ts"],
        linter: { rules: { complexity: { useMaxParams: "off" } } },
      },
    ],
  };
  const baseline = ["useMaxParams\tsrc/a.ts"];
  expect(compare(legacyEntries(config), baseline, present)).toEqual([]);
});

test("removing an entry without its baseline line fails", () => {
  const config: Config = {
    overrides: [
      {
        includes: ["src/a.ts"],
        linter: { rules: { complexity: { useMaxParams: "off" } } },
      },
    ],
  };
  const baseline = ["useMaxParams\tsrc/a.ts", "useMaxParams\tsrc/b.ts"];
  const problems = compare(legacyEntries(config), baseline, present);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("src/b.ts");
});

test("a baseline path that no longer exists fails", () => {
  const baseline = ["useMaxParams\tsrc/a.ts", "useMaxParams\tsrc/b.ts"];
  const problems = compare(
    legacyEntries(synthetic),
    baseline,
    (path) => path !== "src/b.ts",
  );
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("src/b.ts");
});

test("a baseline line with a glob fails", () => {
  const problems = compare([], ["noConsole\tsrc/x/**"], present);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("glob");
});
