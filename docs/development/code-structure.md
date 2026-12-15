---
title: Code structure
description: Rules for new code — folders and their imports, small modules, state apart from rendering, reuse and comments — and how older code moves over.
tags: [development, conventions]
keywords: [folders, layers, biome, rendering, state, reuse, comments, legacy exceptions]
---

# Code structure

These rules keep modules small, keep the session logic apart from the
terminal, and make code easy to find and reuse. New code follows them from
the start. Code written before them moves over step by step (see
[Existing code](#existing-code)).

`bun run check` checks most rules with Biome (`biome.json` and the plugins in
`biome-plugins/`). Review checks the rest. Each rule below says which.

## Folders

`src/cli.ts` stays directly in `src/`: it builds into the `taube-monitor` bin at `dist/cli.js`. Every
new module goes into one of these folders:

| Folder | Owns | May import from |
| --- | --- | --- |
| `shared/` | Building blocks without monitor knowledge: text width, clipping, wrapping, time formats. | nothing else |
| `state/` | Session logic: the session model, ordering, grouping, follow-up chains, filters. Pure functions on data. | `shared/` |
| `taube/` | Everything that talks to Taube: the watch and turn streams, the Taube command, replies, interrupts, stops. | `shared/`, `state/` |
| `view/` | Rendering: functions that turn state and a size into rows. No input, no output, no mutation. | `shared/`, `state/` |
| `input/` | Decoding of keys and the mouse, and bindings that turn them into actions. | `shared/`, `state/` |
| `app/` | The running monitor: it holds the mutable view state, applies actions, calls `view/` and writes the frame. | every folder |

- A module may always import from its own folder and from the files still
  directly in `src/`, but not from `cli.ts`. *Biome: `noRestrictedImports`,
  one override per folder.*
- A new module goes into a folder, not directly into `src/`. Its test is
  `test/<folder>/<name>.test.ts`. *Review.*
- A new folder needs a row here, an override in `biome.json` and a section
  in the [architecture overview](architecture.md). *Review.*

## Small modules

- A file has at most 500 lines and a function at most 80, blank lines not
  counted. *Biome: `noExcessiveLinesPerFile`,
  `noExcessiveLinesPerFunction`.*
- A function has a cognitive complexity of 15 or less and at most 4
  parameters. Pass an options object instead of a fifth parameter. *Biome:
  `noExcessiveCognitiveComplexity`, `useMaxParams`.*
- No nested ternaries, no reassigned parameters, no import cycles, no barrel
  files. *Biome: `noNestedTernary`, `noParameterAssign`, `noImportCycles`,
  `noBarrelFile`.*
- A `create…` function holds its state and the wiring, nothing else. A
  helper that does not need that state is a top-level function, exported and
  tested on its own. *Review.*

## State, rendering and input

- `state/` computes: it sorts, groups and filters sessions and returns data.
  It knows nothing about rows, colours or keys.
- `view/` draws: `(state, width, height) → rows`. It does not change the
  state it gets, read input or write to the terminal, so a test can render
  any screen without a TTY.
- `input/` decodes: bytes become key and mouse events, and the bindings turn
  them into actions. Applying an action to the state is a function in
  `state/` or `app/`: `(state, action) → state`.
- Only `cli.ts` and `app/` write to the terminal. *Biome: `noConsole`,
  plugin `no-terminal-write`. The rest: review.*

## Reuse

- Look in `shared/` before you write a helper; the
  [architecture overview](architecture.md) lists what is there. *Review.*
- When a second module needs a helper, move it to `shared/` with a test
  instead of copying it. *Review.*

## Comments

Biome has no rule for missing comments, so review checks these. An export
needs no comment of its own: a name and a signature that say everything
would only get a comment that restates the code.

- A new module starts with one or two sentences on what it owns.
- Comment what the code cannot say: a guarantee or constraint the signature
  does not show, an order that matters, a terminal quirk, a Taube version it
  works around, with the issue number. One or two lines are enough.
- Do not restate the code.

## Existing code

The last overrides in `biome.json` turn single rules off for files written
before these rules. These lists only shrink:

- Never add a file to them. New code that breaks a rule is changed, not
  excepted.
- When a change makes a listed file pass a rule, remove the file from that
  list in the same pull request, together with its line in the baseline
  `test/fixtures/biome-exceptions.txt` (one `rule`, a tab and the file per
  line, bytewise sorted). Biome does not report a stale entry, so run
  `bun run check` after removing it.
- `test/biome-exceptions.test.ts` fails when `biome.json` and the baseline
  differ in either direction, or when a baseline file no longer exists. The
  by-design exceptions (`src/cli.ts` and `src/app/**` for `noConsole` and
  the `no-terminal-write` plugin) are listed in the test, not in the
  baseline.
- When a feature touches a listed file, do not make it worse. Prefer to move
  the touched part into a module in a folder.

The cleanup itself, file by file, is tracked in GitHub issues.
