---
title: doctor and status name a skipped plugin
status: todo
depends: [task-02-a-skipped-plugin-is-kept-on-disk.md]
layer: "server"
refs:
  - "[code://packages/server/src/doctor.ts#L222-L240](../../../../packages/server/src/doctor.ts#L222-L240) - `daemonCheck`, how `doctor` knows a daemon runs"
  - "[code://packages/server/src/doctor.ts#L296-L355](../../../../packages/server/src/doctor.ts#L296-L355) - `pluginCheck`"
  - "[code://packages/server/src/commands/status.ts#L18-L45](../../../../packages/server/src/commands/status.ts#L18-L45) - `ahpd status` and `GET /status`"
  - "[code://packages/server/src/commands/run.ts#L2404-L2410](../../../../packages/server/src/commands/run.ts#L2404-L2410) - the `skipped:` line the status copies"
---

## Objective

`ahpd doctor` fails on a skipped plugin while a daemon runs, and warns about the last start when none runs.
`ahpd status` prints each skipped plugin as `skipped:`, and a served `GET /status` reports the live load's skipped plugins.

## Files

- `UPDATE: packages/server/src/doctor.ts:296-355` - `pluginCheck` reads the file first; a fact for the read, as the other facts are.
- `UPDATE: packages/server/src/commands/status.ts:18-45` - the `skipped:` lines, from the file on the CLI and from the live load when served.
- `UPDATE: packages/server/src/commands/served.ts` - the live load's skipped plugins as a served fact.
- `UPDATE: packages/server/test/doctor.test.ts` - the `doctor` cases.
- `UPDATE: packages/server/test/server-cli-doctor.test.ts` - a status case with a file.

## Steps

1. Read `plugin-failures.json` in `pluginCheck` before the configured plugins.
2. With a daemon running and lines in the file, answer `fail` with `the start at <at> skipped <n> plugins: <plugin>: <line>` and a fix.
3. With no daemon running and lines in the file, answer `warn` with the same line.
4. Give that `warn` a fix that says the next start tries again.
5. Answer `fail` with a fix that names the file when the read fails.
6. Print each entry as `skipped: <plugin>: <line>` in `ahpd status`, and in `--json` as a list.
7. Report the live load's skipped plugins in `GET /status`.

## Validation

- `packages/server/test/doctor.test.ts`: a running daemon with a file fails, a stopped one warns, no file is the check as today.
- `packages/server/test/server-cli-doctor.test.ts`: `ahpd status` prints one `skipped:` line per entry.
- The server suite passes.

## Resume

