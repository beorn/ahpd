---
title: A caller grants only what it holds
status: implemented
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/commands/plugin.ts#L266-L303](../../../../packages/server/src/commands/plugin.ts#L266-L303) - the served install"
  - "[code://packages/server/src/commands/plugin.ts#L360-L375](../../../../packages/server/src/commands/plugin.ts#L360-L375) - the served update"
---

## Objective

A served install or update with `grant: true` writes a grant only when the caller holds it. Otherwise the request is refused with 403 before anything is written.

## Files

- `UPDATE: packages/server/src/commands/plugin.ts:266-375` - pass a check of the caller's grants to the install and the update when served.
- `UPDATE: packages/server/src/install.ts:896-903` - refuse the grants the caller does not hold before `addPluginGrants`.
- `UPDATE: packages/server/src/install.ts:1238-1242` - the same check on the update path.
- `UPDATE: packages/server/test/plugin-install-grants.test.ts` - the cases below; create the file if no grants suite for the served route exists.

## Steps

1. Read the caller as `context.request?.actor` in the served install and update.
2. Pass an option `mayGrant(grant)` to `installPlugins` and `updatePlugins`; leave it undefined for the terminal and for `ROOT`.
3. Before you write a grant, list the grants in `missing` or `askedGrants` that `mayGrant` refuses.
4. Throw an `HttpError(403)` that names those grants when the list is not empty, and write nothing.
5. Keep the install itself: leave the packages installed and the entry enabled, with no grants.

## Validation

- Case: a principal with `plugin:install` only installs with `grant: true` a manifest that asks `terminal:write`.
- That case answers 403, and the entry has no `grants`.
- The same install by a principal that holds `terminal:write` writes the grant.
- A served update that adds a grant follows the same two cases.
- `node tools/test-run.mjs packages/server/test/plugin-install-grants.test.ts` passes.

## Resume

- Built. `installPlugins` and `updatePlugins` take `mayGrant`; `refuseUnheld` in `install.ts` throws `HttpError(403)` naming each grant before `addPluginGrants`. The served commands pass `grantorOf(context)` and rethrow an `HttpError` instead of turning it into a 400.
- A served `plugin update` is the deployment token's alone (`deploymentTokenOnly`), so no person reaches it. Its two cases are tested on `updatePlugins` with `mayGrant`. Over HTTP, a person is refused 403 and the deployment token writes the grant.
- Tests: `packages/server/test/plugin-install-grants.test.ts`, 6 cases.
