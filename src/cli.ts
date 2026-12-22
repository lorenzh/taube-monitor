#!/usr/bin/env node
import { createReadStream } from "node:fs";
import { version } from "../package.json";
import {
  applyEvent,
  InvalidEventError,
  isKnownStatus,
  readEvents,
  statuses,
} from "./events.ts";
import type { MonitorScope } from "./monitor.ts";
import {
  columnNames,
  commands,
  loadSettingsDocument,
  MonitorConfigError,
  presetNames,
} from "./monitor-config.ts";
import type { Session } from "./state/session.ts";
import { ThemeError } from "./themes.ts";

function reportFor(sessions: Map<string, Session>) {
  const counts = { running: 0, completed: 0, failed: 0, interrupted: 0 };
  const sorted = Array.from(sessions.values()).sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (const { status } of sorted) {
    if (isKnownStatus(status)) counts[status]++;
  }
  return { total: sorted.length, counts, sessions: sorted };
}

function cell(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\\|`*_[\]~]/g, "\\$&")
    .replace(/\r\n|[\r\n\u2028\u2029]/g, "<br>");
}

function markdown(report: ReturnType<typeof reportFor>) {
  return [
    "# Taube session report",
    "",
    "## Summary",
    "",
    `Total: ${report.total}`,
    "",
    ...statuses.map((status) => `- ${status}: ${report.counts[status]}`),
    "",
    "## Sessions",
    "",
    "| Taube ID | Harness | Status |",
    "| --- | --- | --- |",
    ...report.sessions.map(
      ({ id, target, status }) =>
        `| ${cell(id)} | ${cell(target)} | ${cell(status)} |`,
    ),
  ].join("\n");
}

const reportUsage = "Usage: taube-monitor report [--json] [FILE]";
const monitorOptions = "[--dispatcher ID | --mine | --demo] [--preset NAME]";
const monitorUsage = `Usage: taube-monitor ${monitorOptions}`;
const reportHelp = `${reportUsage}
Read Taube watch events as UTF-8 NDJSON from FILE or stdin.
On EOF, print a Markdown summary, or use --json for JSON output.
The report command is optional when passing a file, --json or piped input.`;
const monitorHelp = `${monitorUsage}
With a terminal on stdin and stdout, watch all Taube sessions by default.
Already connected hosts and local workflow runs appear when Taube supports them.
Use --dispatcher ID or --mine to restrict the scope.
Use --demo to play synthetic events offline.
The legacy --monitor flag also starts the monitor.
Use --preset NAME to select ${presetNames.join(", ")}. It overrides the file preset.
  default  Arrow keys or j/k to move
  vim      h/j/k/l, Ctrl+U/Ctrl+D to page, g/G to jump
  emacs    Ctrl+P/N/B/F, Alt+V/Ctrl+V to page, Ctrl+S to search

In the timeline, Up/Down select long messages and tool groups. Enter, Space or p toggles them.
Tab and Shift+Tab jump to your next and previous messages. Shift+Down follows the latest event.
Press F2 in the monitor to edit settings, including Mouse control (on by default).
Press F3 to request a stop for the selected live run.
Press r in session details to reply. Enter sends, Alt+Enter or Ctrl+O adds a line, Esc closes.
A reply runs taube dispatch --session ID --detach: it queues a follow-up for a running run
and resumes a completed or continues a failed or interrupted run in a new run.
A ⚑ marks a pending permission request. The monitor shows permission requests but does not answer them.
Monitor settings: ~/.taube/monitor/config.json. Themes: ~/.taube/themes/.
Set LOSOFT_TAUBE_HOME to choose the Taube home directory. The default is ~/.taube.
A custom Taube home needs Taube 0.1.9 or later or a build with --print-home.
Example: {"preset":"vim","bindings":{"help":["?","F"]},"columns":["session","status"]}
Bindings replace an action's keys. Use a single key or a nonempty array.
Keys: visible ASCII characters (case-sensitive), Up, Down, Left, Right, PageUp,
PageDown, Home, End, Enter, Space, Tab, Backspace, Delete, Ctrl+letter and Alt+letter.
Shift+ works with Tab and the arrow, page, Home and End keys, as in Shift+Down.
Esc and Ctrl+C are fixed. Terminals send Ctrl+H/I/J/M as Backspace, Tab and Enter,
so bind those keys instead. In the reply input, Ctrl+J and Ctrl+M send like Enter;
Alt+Enter or Ctrl+O adds a line.
During search, type to filter, Backspace to erase,
Enter to accept or Esc to cancel.
Actions: ${Object.keys(commands).join(", ")}.
Columns (in any order): ${columnNames.join(", ")}.
The session column shows the ACP ID. The alias column shows the request ID.
The project column shows the project root or, if unavailable, the invocation directory. The directory column shows the target cwd.
The caller column shows the recorded caller host and conversation ID.
With default bindings, press ? to see shortcuts and q to quit.`;

// Only these diagnostics are safe to print. I/O errors can include the path.
class CliError extends Error {}

function isHelp(args: string[]) {
  return args.length === 1 && (args[0] === "--help" || args[0] === "-h");
}

const terminal = process.stdin.isTTY && process.stdout.isTTY;

function monitorArgs(args: string[], usage: string) {
  function optionValue(value: string | undefined) {
    if (!value?.trim() || value.startsWith("-")) throw new CliError(usage);
    return value;
  }

  let scope: MonitorScope = { kind: "all" };
  let preset: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === "--preset" && preset === undefined) {
      preset = optionValue(args[++i]);
      continue;
    }
    if (scope.kind !== "all") throw new CliError(usage);
    switch (flag) {
      case "--mine":
        scope = { kind: "mine" };
        break;
      case "--demo":
        scope = { kind: "demo" };
        break;
      case "--dispatcher": {
        const id = optionValue(args[++i]);
        if (id.includes("\0")) throw new CliError(usage);
        scope = { kind: "dispatcher", id };
        break;
      }
      default:
        throw new CliError(usage);
    }
  }
  return { scope, preset };
}

async function monitor(args: string[], usage: string) {
  if (isHelp(args)) {
    console.log(monitorHelp);
    return;
  }
  const { scope, preset } = monitorArgs(args, usage);
  const document = await loadSettingsDocument(preset);
  if (!terminal) {
    throw new CliError("Monitor requires a terminal on stdin and stdout.");
  }
  const { runMonitor } = await import("./monitor.ts");
  const result = await runMonitor(scope, document, preset);
  if (result.failure) console.error(result.failure);
  process.exitCode = result.code;
}

async function report(args: string[]) {
  if (isHelp(args)) {
    console.log(reportHelp);
    return;
  }
  let json = false;
  let file: string | undefined;
  for (const arg of args) {
    if (arg === "--json" && !json) json = true;
    else if (!arg.startsWith("-") && file === undefined) file = arg;
    else throw new CliError(reportUsage);
  }

  const sessions = new Map<string, Session>();
  const input = file === undefined ? process.stdin : createReadStream(file);
  for await (const event of readEvents(input, (session) => session))
    applyEvent(sessions, event);
  const summary = reportFor(sessions);
  console.log(json ? JSON.stringify(summary) : markdown(summary));
}

const args = process.argv.slice(2);
const first = args[0];
const monitorMode =
  (args.length === 0 && terminal) ||
  first === "--monitor" ||
  first === "--mine" ||
  first === "--dispatcher" ||
  first === "--demo" ||
  first === "--preset";

async function main() {
  if (isHelp(args)) {
    console.log(
      `${monitorHelp}\n\n${reportHelp}\n\nRequires Node.js 22.13 or newer. Live monitoring uses an existing taube on PATH or the installed Taube dependency.\nOther options: --help, -h, --version`,
    );
  } else if (args.length === 1 && first === "--version") {
    console.log(version);
  } else if (first === "--monitor") {
    await monitor(
      args.slice(1),
      `Usage: taube-monitor --monitor ${monitorOptions}`,
    );
  } else if (monitorMode) {
    await monitor(args, monitorUsage);
  } else {
    await report(first === "report" ? args.slice(1) : args);
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof CliError ||
      error instanceof InvalidEventError ||
      error instanceof MonitorConfigError ||
      error instanceof ThemeError
      ? error.message
      : monitorMode
        ? "Unable to run monitor."
        : "Unable to read input.",
  );
  process.exitCode = 1;
});
