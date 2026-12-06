export const headings = {
  feat: "Features",
  fix: "Bug fixes",
  docs: "Documentation",
  style: "Style",
  refactor: "Refactoring",
  perf: "Performance",
  test: "Tests",
  build: "Build",
  ci: "Continuous integration",
  chore: "Chores",
  revert: "Reverts",
};

export function parseSubject(subject: string) {
  if (/[\r\n\u2028\u2029]/u.test(subject)) return;
  const match = /^([a-z]+)(?:\(([^()]+)\))?(!)?: (.+)$/u.exec(subject);
  if (!match || !Object.hasOwn(headings, match[1])) return;
  const [, type, scope, breaking, description] = match;
  if (!description.trim() || (scope && !scope.trim())) return;
  return {
    type: type as keyof typeof headings,
    scope: scope as string | undefined,
    breaking: !!breaking,
    description: description.trim(),
  };
}

if (import.meta.main) {
  const path = process.env.GITHUB_EVENT_PATH;
  if (!path) throw new Error("Missing GitHub event path");
  const event = await Bun.file(path).json();
  if (!parseSubject(event.pull_request.title))
    throw new Error(
      "Use a conventional PR title, for example fix(cli): handle empty input",
    );
}
