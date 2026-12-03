---
title: doctor and status name a skipped plugin
status: done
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

Built 2026-12-02.

- `packages/server/src/doctor.ts` - `DoctorFacts.pluginFailures` reads the record, defaults to `readPluginFailures`, and `realFacts` sets it. `pluginCheck` reads it after the configuration parses and before the configured plugins. A file that does not read fails, with the reason and a fix that names the path. A record with failures fails while a daemon runs, and warns when none does; both lines read `the start at <at> skipped <n> plugin[s]: <plugin>: <line>`.
- `packages/server/src/commands/status.ts` - a local status reads the file and prints each entry as `skipped: <plugin>: <line>`, and gives the list to `--json`. A file that does not read is left to `ahpd doctor`, so the status still answers. A served status prints the live load's list.
- `packages/server/src/commands/served.ts` - `ServedRunning.skipped` carries the live load's entries.
- `packages/server/src/commands/run.ts` - the served fact is built from the alerts and the loaded names of the live load, so a reload moves it.
- `packages/server/test/doctor.test.ts` - a running daemon with a file fails, a stopped one warns, and a file that does not read fails naming the file.
- `packages/server/test/server-cli-doctor.test.ts` - `status` prints one `skipped:` line per entry, and `--json` holds the list.

`node tools/test-run.mjs packages/server/test/doctor.test.ts` passed 32 tests, and `node tools/test-run.mjs packages/server/test/server-cli-doctor.test.ts` passed 7. `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` passed.
