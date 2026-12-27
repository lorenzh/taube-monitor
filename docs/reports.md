---
title: Export a report
description: Record Taube watch events and turn them into a Markdown or JSON summary.
tags: [terminal, report, export]
keywords: [report, export, NDJSON, JSON, Markdown, watch events, summary]
---

# Export a report

A report is a summary of recorded Taube sessions: how many there were, how they
ended and which harness ran them. First record the watch events of Taube in a
file. This example records the dispatcher `review`:

```sh
taube sessions watch --dispatcher review > review.local.ndjson
# Stop the watcher with Ctrl-C when you have the events you need.
```

Then make the report. It's Markdown by default. Add `--json` for JSON.

```sh
taube-monitor report review.local.ndjson
taube-monitor report --json < review.local.ndjson
```

The report reads a file or standard input and prints when the input ends. You
can leave out `report` if you pass a file, `--json` or piped input.
`taube-monitor --help` or `-h` shows the usage, and `taube-monitor --version`
shows the installed version.

## JSON output

`--json` prints one object:

| Field | Content |
| --- | --- |
| `total` | Number of sessions, including those with an unfamiliar status |
| `counts` | Number of sessions with the status `running`, `completed`, `failed` and `interrupted`. Other statuses aren't counted here |
| `sessions` | All sessions, sorted by ID |

## Input format

The input is UTF-8 newline-delimited JSON with one watch event per line. There
are two event types:

- `snapshot` replaces the whole list with its `sessions` array.
- `status` adds or updates one `session` by ID.

Each session needs `id`, `target` (the harness) and `status` as nonblank strings.
This line records a running session:

```json
{"type":"status","session":{"id":"demo-run","target":"demo-agent","status":"running"}}
```

The live monitor ignores Taube watch lines of unknown types; report mode rejects them.
If a line has an unknown event type or is malformed, the report prints its line
number and exits with status 1.
