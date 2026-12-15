# Agent Instructions

## Package Manager
- Consumers use Node.js 22.13 or newer. Use Bun for source development and builds.
- Use **Bun** (version in `package.json` `packageManager`): `bun install --frozen-lockfile`

## Commands
| Task | Command |
|------|---------|
| Test file | `bun test test/<name>.test.ts` |
| Lint, format, and type checks | `bun run check` |
| All tests | `bun test` |
| Report demo | `bun run demo` |
| Published demo (TTY) | `npx @losoft/taube-monitor --demo` |
| Node bundle and demo (TTY) | `bun run build`, then `node dist/cli.js --demo` |
| Interactive source demo (TTY) | `bun src/cli.ts --demo` |
| Plugin checks | `claude plugin validate .claude-plugin/marketplace.json`, `claude plugin validate plugins/taube-monitor`, `claude plugin test plugins/taube-monitor` |

Run `bun run check`, `bun test` and `bun run demo` before proposing a change.

## External References
| Need | File |
|------|------|
| Contributing, PR rules | `CONTRIBUTING.md` |
| Usage, settings, plugin | `README.md` |
| Development guide, live Taube runs, testing, conventions | `docs/development/README.md` |
| Modules, data flow, design folders | `docs/development/architecture.md` |
| Code structure rules | `docs/development/code-structure.md` |
| Release, title check, publishing | `docs/development/releasing.md` |
| Security policy | `SECURITY.md` |

## Key Conventions
- Follow `docs/development/code-structure.md`: new modules go into a folder of `src/`, stay small, keep state apart from rendering, reuse `src/shared/`, and comment what the code cannot say. `bun run check` enforces most of it; never add a file to the legacy exception lists in `biome.json`; `test/biome-exceptions.test.ts` fails when they grow, and a removal also removes its line in `test/fixtures/biome-exceptions.txt`.
- Write TypeScript: CLI in `src/` with tests in `test/`; Claude Code plugin hooks in `plugins/taube-monitor/hooks/` with tests beside them, which CI runs through `claude plugin test`; `test/test-roots.test.ts` fails on any other test file outside `test/`.
- Follow the [Taube compatibility policy](docs/development/README.md#taube-compatibility-policy) for watch and turn stream changes.
- Use synthetic sessions in fixtures, examples and previews; never real exports or transcripts.
- Verify terminal layout changes in a real TTY at narrow and wide sizes.
- Do not edit versions, plugin versions or `CHANGELOG.md`; the release workflow owns them.
- Do not push to `release/next`; the release workflow owns it.
- PR title: `type(scope)!: description` with `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore` or `revert`; it becomes the squash subject.
