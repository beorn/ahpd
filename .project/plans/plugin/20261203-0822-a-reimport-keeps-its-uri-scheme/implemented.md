---
title: A reimport keeps its URI scheme - implemented
date: 2026-12-03
refs:
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts)"
  - "[code://packages/server/src/applyplugins.ts](../../../../packages/server/src/applyplugins.ts)"
---

A plugin that serves a URI scheme and holds no port is reimported with no restart. New options apply live too, when its new code serves the same schemes. A resource watch on the scheme moves to the new provider.

## What was built

- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - `portMoved` refuses a moved port, or a scheme added or removed. `replace` calls `moveWatches` for each scheme served by a new object.
- [`code://packages/server/src/applyplugins.ts`](../../../../packages/server/src/applyplugins.ts) - `holdsPort` and `sameSchemes`. New code that serves other schemes goes out, and a reload applies the old module again.
- `docs/plugins/PLUGINS.md`, the plugins channel's method descriptions, `specs/plugin-loading.md` and `docs/updates/v0_17.md`.

## Verified

- `host-replace.test.ts`: a swap reads through the new provider, a scheme added or removed is refused, and a watch moves.
- `plugin-live.test.ts`: a reload and new options swap live, and a reload that drops its scheme answers a restart and keeps the old code.
- Each of the six fails on the code before this plan. `pnpm typecheck` passes, and the sdk and server suites pass.

## Departures from the plan

- The owner check is in `applyPlugins`, and the fold is unchanged.
- The host cases are in `host-replace.test.ts`, and there is no channel case: a channel swap is not new here.

## Left for later

- The check by hand: *Reimport* on push under `npm run dev`, once this branch is the running daemon.
