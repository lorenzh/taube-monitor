// Recognizes the diagnostic of a Taube CLI that predates a `sessions`
// subcommand: either its usage line for `sessions` without that subcommand,
// or an "unknown command" style error that names it. The stop and turns
// readers each had their own copy; the copies had drifted apart, so each
// subcommand keeps the pattern its reader used.
type Pattern = { error: RegExp; names: RegExp };

const patterns: Record<"stop" | "turns", Pattern> = {
  stop: {
    error:
      /\b(unknown|unrecogni[sz]ed|unsupported|invalid|unexpected|no such)\b.*?\b(command|subcommand|argument|action|verb)\b/i,
    names: /\bstop\b/i,
  },
  turns: {
    error:
      /(unknown|unrecogni[sz]ed|unsupported|invalid|unexpected|no such).*?(command|argument|option|flag|action|verb)/i,
    names: /\bturns\b|--watch\b/i,
  },
};

export function unsupportedSubcommand(
  text: string | undefined,
  subcommand: keyof typeof patterns,
) {
  const pattern = patterns[subcommand];
  const usage = new RegExp(
    String.raw`\busage:\s*taube sessions\b(?!\s+${subcommand}\b)`,
    "i",
  );
  return text
    ?.split("\n")
    .some(
      (line) =>
        usage.test(line) ||
        (pattern.error.test(line) && pattern.names.test(line)),
    );
}
