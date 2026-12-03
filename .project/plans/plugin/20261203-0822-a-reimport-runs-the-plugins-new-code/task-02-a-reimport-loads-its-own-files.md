---
title: A reimport loads the plugin's own files
status: done
depends: [task-01-the-dev-hook-ignores-the-query.md]
layer: "server, docs"
refs:
  - "[code://packages/server/src/plugins.ts#L1490-L1512](../../../../packages/server/src/plugins.ts#L1490-L1512) - `namePlugin` sets `?reload=<count>` on the entry URL"
  - "[code://packages/server/src/main.ts](../../../../packages/server/src/main.ts) - where the daemon registers its hook before any plugin loads"
  - "[code://scripts/dev.mjs](../../../../scripts/dev.mjs) - the pattern: `registerHooks` with a `resolve` hook"
  - "[code://packages/server/test/plugin-live.test.ts#L416-L470](../../../../packages/server/test/plugin-live.test.ts#L416-L470) - the reload cases this task extends"
---

## Objective

A reimport runs the new code of every file the plugin imports by a relative path.
A package under `node_modules` keeps the copy it has.

## Files

- `CREATE: packages/server/src/reloadhook.ts` - the resolve hook that carries the `reload` query to relative imports.
- `UPDATE: packages/server/src/main.ts` - register the hook with `module.registerHooks` before the plugins load.
- `UPDATE: packages/server/test/plugin-live.test.ts` - a reload case over a plugin whose entry re-exports a second file.
- `CREATE: packages/server/test/reload-hook.test.ts` - the hook's cases on its own.
- `UPDATE: docs/plugins/PLUGINS.md:2326-2330` - a reimport loads the plugin's own files, and keeps one copy of them per reimport.
- `UPDATE: .project/specs/plugin-loading.md` - the reload requirement, with the plugin's own files.

## Steps

1. Write `reloadHook(specifier, context, next)` in `reloadhook.ts`, which calls `next` first and works on the URL it answers.
2. Return the answer unchanged when the parent URL has no `reload` search parameter.
3. Return it unchanged for a bare specifier, a URL that is not `file:`, or a path under `/node_modules/`.
4. Set the parent's `reload` value on the resolved URL, and keep any other search parameter it has.
5. Register the hook in `main.ts` with `module.registerHooks({ resolve: reloadHook })`, before the first plugin import.
6. Register it in the test setup that loads plugins, so `plugin-live.test.ts` runs the same path.
7. Write the reload case: an entry that re-exports `./tool.js`, a rewrite of `tool.js`, a reimport, and the new tool answers.
8. Write the hook cases: a parent with no query, a bare specifier, a `node_modules` target, and a parent with `reload=2`.
9. Write the docs and the spec lines.

## Validation

- `reload-hook.test.ts` passes its four cases.
- The new `plugin-live.test.ts` case fails with `main.ts` unchanged and passes with the hook.
- `npm test -w packages/server` passes.
- `npm run typecheck` passes.

## Resume

- **Done 2026-12-03:** `reloadhook.ts` holds `reloadHook` and `registerReloadHook`. `namePlugin` registers the hook before its first import with a count above zero. The docs and `plugin-loading.md` say a reload runs the plugin's own files. `reload-hook.test.ts` has four cases of the rule and one end to end. The 26 `plugin-*` files pass, and `pnpm typecheck` passes.
- **Departure:** the hook is registered by `namePlugin`, not in `main.ts`. Every process that reimports then has it, and a process that never reimports pays nothing.
- **Departure:** vitest resolves a plugin's imports itself and never calls a Node hook, as a probe showed. The end-to-end case runs a `node` of its own with `scripts/dev.mjs`, and `plugin-live.test.ts` is unchanged.
- **Verified:** the end-to-end case answers the old word with the hook off, and "Cannot find module .../plugin.js" with task 01 reverted.
