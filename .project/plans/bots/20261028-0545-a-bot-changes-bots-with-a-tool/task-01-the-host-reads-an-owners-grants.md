---
title: The host reads an owner's grants for a plugin
status: done
depends: []
layer: "packages/sdk, packages/server"
refs:
  - "[code://packages/sdk/src/types/plugin.ts#L1160-L1211](../../../../packages/sdk/src/types/plugin.ts#L1160-L1211) - the optional readers `placeMachine` and the machine file readers, the shape the new reader copies"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1795-L1810](../../../../packages/sdk/src/plugins/plugins.ts#L1795-L1810) - where the plugin host serves its readers"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1340-L1360](../../../../packages/sdk/src/plugins/plugins.ts#L1340-L1360) - `HostRecordingOptions`, where a live reader of the host is handed in"
  - "[code://packages/sdk/src/host/owners.ts#L112-L116](../../../../packages/sdk/src/host/owners.ts#L112-L116) - `actingFor`, the host's one answer for whom an owner acts"
  - "[code://packages/server/src/plugins.ts#L2530-L2560](../../../../packages/server/src/plugins.ts#L2530-L2560) - the daemon's options for each plugin host"
  - "[code://packages/sdk/src/types/users.ts#L42-L70](../../../../packages/sdk/src/types/users.ts#L42-L70) - `Principal`, which can carry a token"
---

## Objective

A plugin asks the host what the owner of one of its records may do. The answer is the owner's id, roles, memberships and grants, the host itself for a `root:` or `plugin:` owner, or nothing.

## Files

- `UPDATE: packages/sdk/src/types/plugin.ts:1160-1211` - the optional `PluginHost.ownerGrants` and the type it answers.
- `UPDATE: packages/sdk/src/plugins/plugins.ts:1340-1360` - an optional `owners` reader in `HostRecordingOptions`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts:1795-1810` - serve `ownerGrants` from that reader, and nothing where it is absent.
- `UPDATE: packages/sdk/src/index.ts` - export the new type.
- `UPDATE: packages/server/src/plugins.ts:2530-2560` - hand each plugin host the host's `actingFor`.
- `CREATE: packages/sdk/test/plugin-owner-grants.test.ts` - the cases of the reader.

## Steps

1. Add `OwnerGrants` to `types/plugin.ts`: `id`, `roles`, `memberships` and `can(grant)`, with no token.
2. Add the optional `ownerGrants?(owner: Owner): Promise<OwnerGrants | 'host' | undefined>` to `PluginHost`, with a TSDoc comment.
3. Add an optional `owners` reader to `HostRecordingOptions`, which the host calls on each use, like `computers`.
4. Serve `ownerGrants` from it: `'host'` for a root answer, the principal's four fields for a person, and nothing otherwise.
5. Read how the daemon reaches the host's `owners` module, and hand its `actingFor` in `packages/server/src/plugins.ts`.
6. Copy no `token` and no other field of the principal into the answer.

## Validation

- `packages/sdk/test/plugin-owner-grants.test.ts`: a `user:` owner the users file names, and a `user:` owner nobody knows.
- Cases: a `root:` owner, a `plugin:` owner and a `team:` owner.
- A case checks that the answer has no `token`, even where the principal carries one.
- A case checks a host built with no `owners` reader answers nothing.
- `node tools/test-run.mjs packages/sdk` and `packages/server` pass.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.

## Resume

Done on 2026-12-04.

- `PluginHost.ownerGrants` and `OwnerGrants` are in `packages/sdk/src/types/plugin.ts`, exported through `types/index.ts`, which `index.ts` re-exports whole.
- The host had no way out to the daemon for `actingFor`, so `Host` gained `actingFor`, served from the host's own `owners` module.
- `run.ts` binds it once `createHost` returns, and hands it to the plugin set as `owners`, which `packages/server/src/plugins.ts` gives each plugin host.
- The plugin host answers `'host'` for every owner on a host with no users directory, and nothing for a person whose `standing` answers false.
- `packages/server/test/plugin-owner-grants.test.ts` and its fixture check the daemon's wiring, beside the SDK test.
- Found for task 02: the plugin's own connection sends a Back's turn. `ToolCall.may`, `person` and `teams` answer for `plugin:bot` there, not for the person talking. Only the policy check of the turn is the session owner's.
