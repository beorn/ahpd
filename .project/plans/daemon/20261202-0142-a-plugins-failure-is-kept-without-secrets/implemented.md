---
title: A plugin's failure is kept without secrets - implemented
date: 2026-12-02
refs:
  - git://f85ab02820a2fb601bf220ce0499d723aaf1b067
  - "[code://packages/server/src/pluginfailures.ts](../../../../packages/server/src/pluginfailures.ts)"
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts)"
---

No value of a plugin's `writeOnly` or `secret` option reaches a log line, an alert or a record.
A start or a reload that skipped a plugin keeps it in a file beside the config.
`ahpd doctor` and `ahpd status` name the skipped plugin after the start's own output is gone.

## What was built

- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) - `loadProblemOf` takes out each secret option value the error quoted, then clears the text as `redaction.ts` does. Alerts, log lines and the load problem go through it.
- [`code://packages/server/src/pluginschannel.ts`](../../../../packages/server/src/pluginschannel.ts) - a served row is not masked again.
- [`code://packages/server/src/pluginfailures.ts`](../../../../packages/server/src/pluginfailures.ts) - writes `plugin-failures.json` beside the config, mode 0600 and atomic. A load that skips none removes it.
- [`code://packages/server/src/doctor.ts`](../../../../packages/server/src/doctor.ts) - fails on the record while a daemon runs, warns when none runs, and fails naming the file when it cannot read it.
- [`code://packages/server/src/commands/status.ts`](../../../../packages/server/src/commands/status.ts) - prints a `skipped:` line per plugin and the list in `--json`. A served status uses the live load.
- [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) and [`code://packages/server/src/commands/served.ts`](../../../../packages/server/src/commands/served.ts) - write the record at start and reload.

## Verified

- The tests are `plugin-failures.test.ts` (new, with the `plugin-warns-secret` fixture), `plugins-channel.test.ts`, `doctor.test.ts` and `server-cli-doctor.test.ts`, all in `packages/server/test`.
- The server suite passes locally, and the reviewer ran it on 2026-12-02.
- The PR body states no counts.

## Departures from the plan

- None.
- `ahpd status` leaves an unreadable record to `ahpd doctor` and still answers. The plan did not decide it, and the build chose that default.

## Left for later

- None.
