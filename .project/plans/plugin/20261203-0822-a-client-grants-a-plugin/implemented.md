---
title: A client grants a plugin what it asks for - implemented
date: 2026-12-03
refs:
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts)"
  - "[code://packages/server/src/pluginschannel.ts](../../../../packages/server/src/pluginschannel.ts)"
  - "[code://packages/server/src/install.ts](../../../../packages/server/src/install.ts)"
  - "[code://packages/sdk/src/types/plugin.ts](../../../../packages/sdk/src/types/plugin.ts)"
---

A plugin row says what the plugin asks for and what its entry lacks. A client grants it with `x-ahpd/plugins/grant`, and an install and a reload answer the gap.

## What was built

- [`code://packages/sdk/src/types/plugin.ts`](../../../../packages/sdk/src/types/plugin.ts) - `PluginManifest.grants`, what the plugin's own connection asks for.
- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) - `manifestFields` sends `grants`. `ungrantedOf` and `grantsOfSpec` are the one rule the alert, the row and the method read.
- [`code://packages/server/src/pluginschannel.ts`](../../../../packages/server/src/pluginschannel.ts) - a row's `ungranted`, `x-ahpd/plugins/grant` under `plugin:install`, and `ungranted` on the install and reload answers.
- [`code://packages/server/src/install.ts`](../../../../packages/server/src/install.ts) - `addPluginGrants` is exported, and `unheldRefusal` holds the words `refuseUnheld` answers.
- `docs/plugins/PLUGINS.md`, `docs/plugins/WEBHOOKS.md`, `docs/updates/v0_17.md` and `specs/people-roles-and-grants.md`.

## Verified

- `plugins-channel.test.ts`: four new cases over the fixture `plugin-asks`. They cover the row, a grant, the refusals and the two answers.
- `pnpm typecheck` passes, and the server suite passes.

## Departures from the plan

- `ungrantedOf` takes no users-directory flag, because the loader has no such rule.
- The refusal is a protocol error, -32009, not HTTP 403.
- The cases are in `plugins-channel.test.ts`, not `plugin-grants.test.ts`.

## Left for later

- What [deferred.md](deferred.md) lists, ahpw's *Allow* first.
