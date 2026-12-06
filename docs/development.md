---
title: Development
description: Run the monitor demos and check changes to the CLI and the Claude Code plugin.
tags: [development, terminal, plugin]
keywords: [demo, watch mode, checks, tests, validation, Claude Code]
---

# Development

See the [contribution guide](../CONTRIBUTING.md) for pull request rules.

## Monitor checks

Install the locked dependencies with `--frozen-lockfile`. Bun’s `--watch` flag
restarts the command when source files change. The monitor’s `--demo` flag
uses sample sessions.

```sh
bun install --frozen-lockfile
bun --watch src/cli.ts --demo
```

Quit the terminal demo with `q`. Run the remaining checks. The `demo` script
prints a report from sample events.

```sh
bun run check
bun test
bun run demo
```

## Claude Code plugin checks

Run these checks with a Claude Code installation that supports function-hook
modules. See [plugin requirements](claude-code-plugin.md) for details.

```sh
claude plugin validate .claude-plugin/marketplace.json
claude plugin validate plugins/taube-monitor
claude plugin test plugins/taube-monitor
```
