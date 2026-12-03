---
title: A reimport runs the plugin's new code - implemented
date: 2026-12-03
refs:
  - "[code://packages/server/src/reloadhook.ts](../../../../packages/server/src/reloadhook.ts)"
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts)"
  - "[code://packages/server/src/applyplugins.ts](../../../../packages/server/src/applyplugins.ts)"
  - "[code://scripts/dev-hooks.mjs](../../../../scripts/dev-hooks.mjs)"
---

A reimport runs the new code of every file the plugin imports by a relative path. A TypeScript plugin run from source imports again under `npm run dev`. A reimport imports before it closes the plugin, so new code that fails leaves the old code running, with a `reload` alert on the row.

## What was built

- [`code://scripts/dev-hooks.mjs`](../../../../scripts/dev-hooks.mjs) - `rewrite` reads the parent's path without its query, so `index.ts?reload=1` maps `./plugin.js` to `./plugin.ts`.
- [`code://packages/server/src/reloadhook.ts`](../../../../packages/server/src/reloadhook.ts) - `reloadHook` gives each relative import of a reimported module the parent's `reload` count, outside `node_modules`. `registerReloadHook` registers it once.
- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) - `namePlugin` registers the hook before its first reimport. The plugin set has `stage` and `load(entry, imported)`, and a held plugin keeps the module it was applied from.
- [`code://packages/server/src/applyplugins.ts`](../../../../packages/server/src/applyplugins.ts) - import, close, apply, with the old module applied again when the new `apply` throws. A plugin closed and not loaded again sets `changed`, so the host drops its fold.
- `docs/plugins/PLUGINS.md` and `specs/plugin-loading.md` say what a reload loads and what a failed one leaves.

## Verified

- `scripts/dev-hooks.test.ts`: four cases.
- `reload-hook.test.ts`: four cases of the hook's rule, and one end to end in a `node` of its own. That case answers the old code with the hook off, and "Cannot find module .../plugin.js" with the dev hook as it was.
- `plugin-live.test.ts`: three new cases, which fail on the code before task 03.
- `pnpm typecheck` passes, and the server suite passes.

## Departures from the plan

- The hook is registered by `namePlugin` before the first reimport, not in `main.ts`.
- vitest never calls a Node resolve hook, so the reimport's end-to-end case runs in a child `node`, and `plugin-live.test.ts` has no two-file case.
- The dev hook's test is a vitest file, `scripts/dev-hooks.test.ts`, not `node:test`.

## Left for later

- The checks by hand under `npm run dev`, once this branch is the running daemon.
