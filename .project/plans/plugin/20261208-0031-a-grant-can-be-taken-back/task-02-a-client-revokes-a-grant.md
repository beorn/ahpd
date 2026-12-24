---
title: A client revokes a grant
status: done
depends: []
layer: "server, docs"
refs:
  - "[code://packages/server/src/install.ts#L967-L985](../../../../packages/server/src/install.ts#L967-L985) - `addPluginGrants`, whose entry editor the removal shares"
  - "[code://packages/server/src/pluginschannel.ts#L856-L895](../../../../packages/server/src/pluginschannel.ts#L856-L895) - `grantMethod`, the sibling"
  - "[code://packages/server/src/pluginschannel.ts#L841-L854](../../../../packages/server/src/pluginschannel.ts#L841-L854) - the reload, which reads `ungranted` after `changed`"
  - "[code://packages/server/test/fixtures/plugin-asks/index.ts](../../../../packages/server/test/fixtures/plugin-asks/index.ts) - the fixture that asks for three grants"
---

## Objective

`x-ahpd/plugins/revoke` takes `{ id, grants }`, removes those grants from the plugin's entry, and applies the plugin.
It answers `{ id, revoked, restart }`, with `ungranted` when the manifest asks for one the entry now lacks.

## Files

- `UPDATE: packages/server/src/install.ts:956-985` - one entry editor for grants, `addPluginGrants` over it, and `removePluginGrants`.
- `UPDATE: packages/server/src/pluginschannel.ts` - add `revokeMethod` beside `grantMethod`, and list it.
- `UPDATE: packages/server/test/fixtures/plugin-asks/index.ts` - keep the plugin's host on `globalThis`, so a case connects as the plugin.
- `CREATE: packages/server/test/fixtures/plugin-port-asks/index.ts` - a plugin that holds a port, for the restart case.
- `CREATE: packages/server/test/fixtures/plugin-port-asks/package.json` - its manifest.
- `UPDATE: packages/server/test/plugins-channel.test.ts` - the method's cases.
- `UPDATE: docs/plugins/PLUGINS.md` - the method, its grant, its answer and the port restart.
- `UPDATE: docs/updates/v0_17.md` - one line under *Plugins*.
- `UPDATE: .project/specs/people-roles-and-grants.md` - a client revokes a plugin's grant.

## Steps

1. Move the entry lookup of `addPluginGrants` into one editor that takes a change per entry.
2. Write `removePluginGrants`, which removes each named grant and drops `grants` when it is empty.
3. Write `revocationRefusal`, the words for a grant the entry does not hold, naming a grant that covers it.
4. Add `revokeMethod` under `plugin:install`, taking `id` through `idParam` and `grants` as a list of strings.
5. Refuse an id the file lacks, an empty list, and a grant the entry does not hold, with -32602.
6. Call `removePluginGrants` inside `changed`, and read `ungrantedNow` after it.
7. Keep the fixture's host on `globalThis` as `__pluginAsksHost`.
8. Write a case that the plugin's connection loses `session:create` with no restart, and its old connection closes.
9. Write a case that every other key of the entry and the file stays.
10. Write a case where a caller without `plugin:install` gets a refusal and the file stays.
11. Write cases for a grant not held, a wildcard, a returning `ungranted` and alert, and a port.
12. Write the docs, the update line and the spec lines.

## Validation

- The revoke cases in `plugins-channel.test.ts` pass, and each security case fails with its rule off.
- `node tools/test-run.mjs packages/server` passes.
- `pnpm typecheck` and `pnpm boundary` pass.

## Resume

- **Done 2026-12-08:** `x-ahpd/plugins/revoke` under `plugin:install`, over `removePluginGrants` and `revocationRefusal` in `install.ts`. `addPluginGrants` and `removePluginGrants` share `editPluginGrants`. Seven cases in `plugins-channel.test.ts`.
- **Departure:** the probe for "the grant stops" is `x-ahpd/plugins/details`, gated by `plugin:list` alone. `session:create` cannot show it, because the host also asks `session:write` to use an agent, and `session:write` holds `session:create` as a group.
- **Departure:** the test helper `live()` now hands the host to each plugin's connection after a load, as `run.ts` does.
- **Checked:** each security case fails with its rule off: the grant as `plugin:write`, no apply, the entry rebuilt from `source` and `grants`, and no refusal.
- **Found:** the writer's one rewrite is an old `name` key, which becomes `source`, as for a grant.
