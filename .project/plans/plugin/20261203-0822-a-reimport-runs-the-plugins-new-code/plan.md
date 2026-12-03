---
title: A reimport runs the plugin's new code
domain: plugin
status: built
priority: high
created: 2026-12-03
revalidated: 2026-12-03
requires:
  - plans/plugin/59-a-plugin-loads-and-unloads-live/plan.md
changes:
  - specs/plugin-loading.md
refs:
  - git://8406db06f - the ahpd commit the facts were checked at
  - "[code://scripts/dev-hooks.mjs#L18-L34](../../../../scripts/dev-hooks.mjs#L18-L34) - `rewrite`, which maps `./x.js` to `./x.ts` only when the parent URL ends in `.ts`"
  - "[code://packages/server/src/plugins.ts#L1490-L1512](../../../../packages/server/src/plugins.ts#L1490-L1512) - `namePlugin`, which imports `<url>?reload=<count>` on a reimport"
  - "[code://packages/server/src/plugins.ts#L1567](../../../../packages/server/src/plugins.ts#L1567) - `loadOne`, which already takes a module named before it"
  - "[code://packages/server/src/plugins.ts#L2543-L2560](../../../../packages/server/src/plugins.ts#L2543-L2560) - `reload` and `unload` of the plugin set"
  - "[code://packages/server/src/applyplugins.ts#L179-L214](../../../../packages/server/src/applyplugins.ts#L179-L214) - the apply closes the held plugin, then imports the new code"
  - "[code://packages/server/src/applyplugins.ts#L237-L245](../../../../packages/server/src/applyplugins.ts#L237-L245) - the host takes a new fold only when `changed` is set"
  - "[code://packages/server/src/main.ts](../../../../packages/server/src/main.ts) - the daemon's entry, where its own resolve hook is registered"
  - "[code://packages/server/test/plugin-live.test.ts#L416-L470](../../../../packages/server/test/plugin-live.test.ts#L416-L470) - the reload cases, each with a plugin of one file"
  - "[code://docs/plugins/PLUGINS.md#L2326-L2330](../../../../docs/plugins/PLUGINS.md#L2326-L2330) - the docs say a reload runs the code on disk now"
  - https://nodejs.org/api/module.html#moduleregisterhooksoptions - `module.registerHooks`, in-thread resolve hooks, Node 22.15 and later
---

## Goal

A person who changed a plugin's code clicks *Reimport* and the new code runs, with no restart.
Today a reimport runs only the plugin's entry file, and a TypeScript plugin run from source fails to import at all.
A reimport that fails leaves the plugin's old code running, and says why.

## Reconnaissance

### Searches performed

- `rg -n "registerHooks|module.register" packages scripts` - only `scripts/dev.mjs`, the dev resolver. The daemon registers no hook of its own.
- `rg -n "reload" packages/server/test/plugin-live.test.ts` - three reload cases, each over a plugin of one file.
- A probe on 2026-12-03: `a.mjs` re-exports `./b.mjs`. `import('a.mjs?reload=1')` answers the `b.mjs` of the first import.

### Runtime path

```
x-ahpd/plugins/reload -> changed([id]) -> applyPlugins(reload) -> set.unload(old) -> set.reload(entry) -> namePlugin(<url>?reload=N) -> import() -> loadOne -> host.replace(fold)
```

### Gaps

- `rewrite` reads the parent URL with its query, so `index.ts?reload=1` is not a `.ts` parent. On 2026-12-03 the webhook reimport failed: "Cannot find module .../webhook/src/plugin.js imported from .../webhook/src/index.ts".
- A relative import inside a reimported module resolves to the URL with no query, so Node answers the module it already holds. Every plugin of this repository has an `index.ts` that re-exports `./plugin.js`, so a reimport runs none of its new code.
- The apply closes the held plugin before it imports the new code. An import that fails leaves the plugin closed.
- The apply sets `changed` only for a plugin that loaded. A plugin closed and not loaded again leaves its routes, adapters and channels in the host's fold, with their closers already run.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A reimport loads the plugin's own files again, not only its entry file | Softov, 2026-12-03: "The plugin's own files" | 02 |
| The reload query passes to relative imports outside `node_modules`, through a resolve hook the daemon registers | Softov, 2026-12-03, the same answer | 02 |
| Each reimport keeps one more copy of the plugin's own files in memory until a restart | Softov, 2026-12-03, the same answer; plan 59 already accepted it for the entry file | 02 |
| A reimport whose import fails keeps the old code running, with an alert on the row | Softov, 2026-12-03: "Keep the old code" | 03 |
| A reimport whose new `apply` throws applies the old module again | (defaulted: follows "Keep the old code"; the old module is still held) | 03 |
| The dev hook reads the parent's path without its query | (defaulted: the only reading that matches the hook's intent) | 01 |
| A plugin closed and not loaded again counts as a change, so the host drops its fold | (defaulted: the host must not serve what a closed plugin registered) | 03 |

## Proposed architecture

- **Data flow** - the reload count rides in the URL query, `?reload=N`, from the entry file to every relative import under it.
- **Event flow** - a reimport imports first. Only a module that imported closes the old plugin and applies.
- **State flow** - the plugin set holds the old plugin until the new module imported, and the host's fold changes once per apply.
- **Layer responsibilities** - `dev-hooks.mjs`: `.js` to `.ts` · `reloadhook.ts`: the query to a plugin's own files · `applyplugins.ts`: import, close, apply, fallback.
- **Source-of-truth files** - [`code://packages/server/src/applyplugins.ts`](../../../../packages/server/src/applyplugins.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The dev hook reads a path without its query](task-01-the-dev-hook-ignores-the-query.md) | done | - |
| [02 - A reimport loads the plugin's own files](task-02-a-reimport-loads-its-own-files.md) | done | 01 |
| [03 - A failed reimport keeps the old code](task-03-a-failed-reimport-keeps-the-old-code.md) | done | 02 |

## Risks and tradeoffs

- Memory grows with each reimport, by one copy of the plugin's own files - the docs say so, as plan 59's do for the entry file.
- A module that two plugins share by a relative path gets a second copy - a package under `node_modules` keeps one.
- A hook runs on every resolve in the daemon - it returns at once for a parent with no `reload` in its query.

## Resume state

- **Done so far:** tasks 01, 02 and 03, on 2026-12-03. [implemented.md](implemented.md) says what exists.
- **Next action:** none; the checks by hand under `npm run dev` wait for the branch to be the running daemon.
- **Watch out for:** a test plugin of one file passes with or without task 02. The cases need a plugin whose entry re-exports a second file.
- **Watch out for:** plan 59 found that Vite, under the test runner, handles a plugin's `import()`. A Node resolve hook may not run there. Task 02 checks that first, and uses a spawned daemon if it does not.

## Final verification checklist

- [ ] A reimport of `packages/webhook/src/index.ts` under `npm run dev` succeeds, and a change in `plugin.ts` runs.
- [ ] A built plugin in `dist/` that re-exports a second file runs that file's new code after a reimport. The `.ts` case covers the hook; a `.js` plugin takes the same path without the dev hook.
- [x] A reimport of a file with a syntax error leaves the old plugin running, and its row has an alert.
- [ ] `npm test -w packages/server` and `npm run typecheck` pass.
