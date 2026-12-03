---
title: A plugin's line is masked where it is made
status: todo
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/pluginschannel.ts#L62-L100](../../../../packages/server/src/pluginschannel.ts#L62-L100) - `secretsOf` and `loadProblemOf`"
  - "[code://packages/server/src/pluginschannel.ts#L357-L366](../../../../packages/server/src/pluginschannel.ts#L357-L366) - the mask at serve time"
  - "[code://packages/server/src/plugins.ts#L2178-L2186](../../../../packages/server/src/plugins.ts#L2178-L2186) - `addAlert`"
  - "[code://packages/server/src/plugins.ts#L2402](../../../../packages/server/src/plugins.ts#L2402) - the plugin's `log`"
  - "[code://packages/server/src/plugins.ts#L2420-L2453](../../../../packages/server/src/plugins.ts#L2420-L2453) - a plugin's alert and its load lines"
---

## Objective

Each alert, each load line and each log line of a plugin is masked once, in `plugins.ts`, at every level.
The mask replaces its `writeOnly` and `secret` option values and clears its URLs.
A served row shows that text as it is.

## Files

- `UPDATE: packages/server/src/pluginschannel.ts:62-100` - `secretsOf` and `loadProblemOf` move out; the file imports them.
- `UPDATE: packages/server/src/pluginschannel.ts:357-366` - a served row's `problem` and alerts are shown as stored.
- `UPDATE: packages/server/src/plugins.ts:2402` - the plugin's `log` masks each line before the daemon's log takes it.
- `UPDATE: packages/server/src/plugins.ts:2420-2453` - a plugin's alert and each `one.problems` line are masked before `addAlert` and before the answer.
- `UPDATE: packages/server/test/plugins-channel.test.ts` - the cases in *Validation*.

## Steps

1. Move `secretsOf` and `loadProblemOf` to a shared place in `packages/server/src`, unchanged.
2. Mask `one.problems` in place in `plugins.ts`, so the answer's problems, the row and the stamped lines hold the masked text.
3. Mask a plugin's own alert text before `raised` and `addAlert` see it.
4. Wrap the plugin's `log` so it masks each line before the daemon's log takes it.
5. Remove the serve-time mask in `pluginschannel.ts`.

## Validation

- `packages/server/test/plugins-channel.test.ts`: a plugin with a `writeOnly` option throws the value.
- The same file: its row, its answer's problems and its log line hold `<set>` in its place.
- The same file: the mask covers a warning alert and an `info` log line too.
- The same file: a `$secret` reference stays as written.
- The same file: a served row shows one marker on a URL, not two.
- The server suite passes.

## Resume

