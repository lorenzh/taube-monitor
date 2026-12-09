---
title: Export a report
description: Record Taube watch events and turn them into a Markdown or JSON summary.
tags: [terminal, report, export]
keywords: [report, export, NDJSON, JSON, Markdown, watch events, summary]
---

# Export a report

Report mode reads UTF-8 newline-delimited JSON, one watch event per line. A
`snapshot` replaces the list with its `sessions` array. A `status` event adds or
updates one `session` by ID. Each session needs nonblank strings for `id`,
`target` (the harness) and `status`. For example, this line records a running session.

```json
{"type":"status","session":{"id":"demo-run","target":"demo-agent","status":"running"}}
```

At end of input, `--json` prints an object with `total`, `counts` and `sessions`.
The session list is sorted by ID. Unfamiliar statuses appear in the list and
count toward the total. Only `running`, `completed`, `failed` and `interrupted`
have status counts.

The live monitor ignores Taube watch lines of unknown types; report mode rejects them.
For an unknown event type or malformed input, the report prints the line number
and exits with status 1.

Use `--dispatcher review` to capture a dispatcher named `review`. Use `--json`
for JSON output. The report uses Markdown by default and reads from a file
or standard input. You can omit `report` with a file, `--json` or piped input.
Use `taube-monitor --help` or `-h` for usage and `taube-monitor --version` for the installed version.

```sh
taube sessions watch --dispatcher review > review.local.ndjson
# Stop the watcher with Ctrl-C when you have the events you need.
taube-monitor report review.local.ndjson
taube-monitor report --json < review.local.ndjson
```
