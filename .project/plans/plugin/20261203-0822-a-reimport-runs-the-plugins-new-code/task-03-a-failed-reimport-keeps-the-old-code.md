---
title: A failed reimport keeps the old code
status: done
depends: [task-02-a-reimport-loads-its-own-files.md]
layer: "server, docs"
refs:
  - "[code://packages/server/src/applyplugins.ts#L179-L214](../../../../packages/server/src/applyplugins.ts#L179-L214) - the held plugin is closed before `set.reload` imports"
  - "[code://packages/server/src/applyplugins.ts#L237-L245](../../../../packages/server/src/applyplugins.ts#L237-L245) - `host.replace` runs only when `changed` is set"
  - "[code://packages/server/src/plugins.ts#L1567](../../../../packages/server/src/plugins.ts#L1567) - `loadOne(resolved, options, imported)`, which takes a module already named"
  - "[code://packages/server/src/plugins.ts#L2543-L2560](../../../../packages/server/src/plugins.ts#L2543-L2560) - `reload` raises the count and loads"
---

## Objective

A reimport imports the new module before it closes the old plugin.
An import that fails, or an `apply` that throws, leaves the old code running, and the row says the reimport failed.
A plugin that is closed and not loaded again leaves the host's fold.

## Files

- `UPDATE: packages/server/src/plugins.ts:2543-2560` - split `reload` into `stage`, which imports with the next count, and a load from the staged module.
- `UPDATE: packages/server/src/applyplugins.ts:179-214` - import first, then close, then apply, with the old module as the fallback.
- `UPDATE: packages/server/src/applyplugins.ts:237-245` - count a closed plugin as a change.
- `UPDATE: packages/server/test/plugin-live.test.ts` - the failed import, the failed apply, and the fold after each.
- `UPDATE: docs/plugins/PLUGINS.md:2326-2330` - what a failed reimport leaves running.

## Steps

1. Add `stage(entry)` to the plugin set, which raises the count and answers `namePlugin` for the new URL without applying.
2. In `applyPlugins`, call `stage` for a forced reload before the held plugin closes.
3. On a failed import, keep the held plugin and raise a `warning` alert, `ref: 'reload'`, with the error.
4. When it imported, close the held plugin as today, then call `loadOne` with the staged module.
5. When that `apply` fails, call `loadOne` again with the module the held plugin loaded from, and raise the same alert.
6. Set `changed` to `true` for every held plugin the apply closed.
7. Clear the `reload` alert on the next reimport that applies.
8. Write three cases: a syntax error, an `apply` that throws, and a closed plugin with no route left.

## Validation

- The three `plugin-live.test.ts` cases pass, and the first two fail on the code before this task.
- `npm test -w packages/server` passes.
- `npm run typecheck` passes.
- By hand: under `npm run dev`, a syntax error in `packages/webhook/src/plugin.ts`, then *Reimport*, leaves the row loaded with a warning.

## Resume

- **Done 2026-12-03:** the plugin set has `stage`, which imports with the next count and applies nothing, and `load(entry, imported)`. A held plugin keeps `named`, the module it was applied from. `applyPlugins` stages a forced reload before it closes the held plugin, and keeps the old one on a failed import. It applies `held.named` again when the new `apply` throws, and sets `changed` for every plugin it closed. The alert's `ref` is `RELOAD_ALERT`, `reload`. The next load clears it with the rest of the row, so step 7 needed no code.
- **Verified:** the three new `plugin-live.test.ts` cases fail with `plugins.ts` and `applyplugins.ts` reverted, and pass with them.
- **Not done:** the check by hand under `npm run dev`. The running daemon is the main checkout's, not this branch's.
- **Found:** `Kept.named` held the plan's first import, not the module a reload applied. It holds the applied module now, which is what the fallback needs.
