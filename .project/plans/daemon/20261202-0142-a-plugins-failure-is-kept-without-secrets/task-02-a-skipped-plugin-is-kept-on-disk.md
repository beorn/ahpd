---
title: A skipped plugin is kept on disk
status: done
depends: [task-01-a-plugin-line-is-masked-where-made.md]
layer: "server"
refs:
  - "[code://packages/server/src/config.ts#L794](../../../../packages/server/src/config.ts#L794) - `daemonPath`, the neighbour the new path copies"
  - "[code://packages/server/src/commands/run.ts#L1981](../../../../packages/server/src/commands/run.ts#L1981) - a reload's problems"
  - "[code://packages/server/src/commands/run.ts#L2012](../../../../packages/server/src/commands/run.ts#L2012) - the start's problems"
  - git://e6dd2d9b5 - beorn's `pluginfailures.ts`
---

## Objective

A start or a reload that skipped a plugin writes `plugin-failures.json` beside `daemon.json`, with the time and each skipped plugin and its masked line.
A load with none skipped removes the file.

## Files

- `CREATE: packages/server/src/pluginfailures.ts` - the path, the write, the remove and the read.
- `UPDATE: packages/server/src/commands/run.ts:1981` - a reload writes or removes the file.
- `UPDATE: packages/server/src/commands/run.ts:2012` - the start writes or removes the file.
- `CREATE: packages/server/test/plugin-failures.test.ts` - the cases in *Validation*.

## Steps

1. Write `pluginFailuresPath()` as `join(configDir(), 'plugin-failures.json')`, beside `daemonPath`.
2. Write `{ at, failures: [{ plugin, line }] }` at `0600`, one entry for each plugin that did not load, its line already masked.
3. Remove the file when a load skipped no plugin.
4. Read it back, and throw a reason when the file is not that shape.
5. Call the write after the start's load and after each reload.

## Validation

- `packages/server/test/plugin-failures.test.ts`: a load with one skipped plugin writes one entry with its masked line, at `0600`.
- The same file: the next load with none skipped removes the file.
- The same file: a bad file reads as an error with a reason.
- The server suite passes.

## Resume

Built 2026-12-02.

- `packages/server/src/pluginfailures.ts` - `pluginFailuresPath()` is `join(configDir(), 'plugin-failures.json')`. `pluginFailuresOf(alerts, loaded)` takes one entry per alert id that is not in the load's names, with the last `error` of its row (the fallback is the last alert), sorted by id. `writePluginFailures` stages the record at `0600` and renames it, removes the file when there is nothing to keep, and answers a line instead of throwing when the file itself fails. `readPluginFailures` answers `undefined` when there is no file and throws a reason when what is there is not the record.
- `packages/server/src/commands/run.ts` - the write runs after the start's load's problems are stamped, and after each reload's, so the file always describes the load now running. A line the write cannot make is stamped rather than dropped.
- `packages/server/test/plugin-failures.test.ts` - a real skipped load writes one masked entry at `0600`; a load that skips none removes the file; a loaded plugin's own error is not a failure; a file of the wrong shape reads as an error.

`node tools/test-run.mjs packages/server/test/plugin-failures.test.ts` passed 4 tests.
