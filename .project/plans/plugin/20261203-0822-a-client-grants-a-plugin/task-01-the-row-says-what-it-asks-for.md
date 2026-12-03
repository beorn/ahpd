---
title: The row says what the plugin asks for
status: done
depends: []
layer: "sdk, server"
refs:
  - "[code://packages/server/src/plugins.ts#L877-L893](../../../../packages/server/src/plugins.ts#L877-L893) - `manifestFields`"
  - "[code://packages/server/src/plugins.ts#L1688-L1703](../../../../packages/server/src/plugins.ts#L1688-L1703) - the alert that computes what is ungranted"
  - "[code://packages/sdk/src/types/plugin.ts#L1827](../../../../packages/sdk/src/types/plugin.ts#L1827) - `PluginManifest`"
  - "[code://packages/server/src/pluginschannel.ts#L276-L336](../../../../packages/server/src/pluginschannel.ts#L276-L336) - `rowOf`"
---

## Objective

A plugin row carries the manifest's `grants`, and `ungranted`, the grants it asks for that its entry does not hold.
The load alert reads the same list.

## Files

- `UPDATE: packages/sdk/src/types/plugin.ts:1827` - add `grants` to `PluginManifest`, what the plugin's own connection asks for.
- `UPDATE: packages/server/src/plugins.ts:877-893` - `manifestFields` sends `grants`.
- `UPDATE: packages/server/src/plugins.ts:1688-1703` - move the ungranted list into an exported `ungrantedOf(manifest, spec, hasUsers)`, and build the alert from it.
- `UPDATE: packages/server/src/pluginschannel.ts:276-336` - the row carries `ungranted` when it is not empty.
- `UPDATE: packages/server/test/plugin-grants.test.ts` - the row's cases.

## Steps

1. Add `grants?: string[]` to `PluginManifest`, with a comment that says it is the plugin's own connection's list, not `callerGrants`.
2. Add `grants` to what `manifestFields` answers, beside `callerGrants`.
3. Write `ungrantedOf`, which applies the users-directory rule and `holds` to the manifest's `grants` and the entry's `grants`.
4. Build the alert from `ungrantedOf`, with its words unchanged.
5. Add `ungranted` to the row in `rowOf`, from the loaded manifest or the one read without import.
6. Write four cases: an entry with no grants, with some, with a covering group, and a host with no users.

## Validation

- `plugin-grants.test.ts` passes its new cases.
- `npm test -w packages/server` passes.
- `npm run typecheck` passes.

## Resume

- **Done 2026-12-03:** `PluginManifest` has `grants`, and `manifestFields` sends it. `ungrantedOf(asked, held)` and `grantsOfSpec(spec)` are exported from `plugins.ts`, and the load alert reads `ungrantedOf`. A row carries `ungranted` when it is not empty.
- **Departure:** `ungrantedOf` takes no users-directory flag. The loader has no such rule: a host with no users does not gate the plugin's connection, and the alert is raised on every host. `ungranted` follows the alert.
- **Departure:** the cases are in `plugins-channel.test.ts`, which serves rows, over a new fixture `plugin-asks`. They are not in `plugin-grants.test.ts`.
