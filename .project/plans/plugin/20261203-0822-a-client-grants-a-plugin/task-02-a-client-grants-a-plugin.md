---
title: A client grants a plugin
status: done
depends: [task-01-the-row-says-what-it-asks-for.md]
layer: "server, docs"
refs:
  - "[code://packages/server/src/pluginschannel.ts#L436-L449](../../../../packages/server/src/pluginschannel.ts#L436-L449) - `changed`, which writes, applies and answers `restart`"
  - "[code://packages/server/src/pluginschannel.ts#L818-L829](../../../../packages/server/src/pluginschannel.ts#L818-L829) - the reload method, the shape of a method that takes `{ id }`"
  - "[code://packages/server/src/install.ts#L934-L944](../../../../packages/server/src/install.ts#L934-L944) - `refuseUnheld`"
  - "[code://packages/server/src/install.ts#L956](../../../../packages/server/src/install.ts#L956) - `addPluginGrants`"
  - "[code://packages/server/src/commands/plugin.ts#L179-L184](../../../../packages/server/src/commands/plugin.ts#L179-L184) - `grantorOf`, root unchecked"
---

## Objective

`x-ahpd/plugins/grant` takes `{ id }`, writes the grants the plugin's entry lacks, and applies the plugin.
It answers `{ id, granted, restart }`.

## Files

- `UPDATE: packages/server/src/install.ts:934-960` - export `refuseUnheld` and `addPluginGrants`.
- `UPDATE: packages/server/src/pluginschannel.ts` - add `PLUGINS.grant` and `grantMethod`, beside the reload method.
- `UPDATE: packages/server/test/plugin-grants.test.ts` - the method's cases.
- `UPDATE: docs/plugins/PLUGINS.md` - the method, its grant and its answer.
- `UPDATE: .project/specs/people-roles-and-grants.md` - a person grants a plugin from a client.

## Steps

1. Export `refuseUnheld` and `addPluginGrants` from `install.ts`, with no change to what they do.
2. Add `grantMethod`, which needs `plugin:install` and takes `id` through `idParam`.
3. Read the row's `ungranted` with `ungrantedOf`, and answer `{ id, granted: [], restart: false }` when it is empty.
4. Refuse with `refuseUnheld`, from the `reader`'s `can`, skipped for root as `grantorOf` does.
5. Call `addPluginGrants` inside `changed`, so the apply runs and `changed` sets `restart`.
6. Answer `{ id, granted, restart }`, with `granted` the list it wrote.
7. Write four cases: six grants lacking, none lacking, a caller without one, and an unknown id.
8. Write the docs and the spec lines.

## Validation

- The four `plugin-grants.test.ts` cases pass.
- `npm test -w packages/server` passes.
- `npm run typecheck` passes.

## Resume

- **Done 2026-12-03:** `x-ahpd/plugins/grant` writes the row's `ungranted` with `addPluginGrants` inside `changed`, and answers `{ id, granted, restart }`. A caller is checked with the reader's `can`, and refused with -32009 in the words of `unheldRefusal`, which `refuseUnheld` now shares. The docs, `WEBHOOKS.md` and `people-roles-and-grants.md` say so.
- **Departure:** the refusal is a protocol error, -32009, not `refuseUnheld`'s HTTP 403. A caller with no principal is limited by nothing, as `grantorOf` treats root.
- **Found:** `addPluginGrants` writes the entry as `{ source, grants }`, as an install's grant does.
