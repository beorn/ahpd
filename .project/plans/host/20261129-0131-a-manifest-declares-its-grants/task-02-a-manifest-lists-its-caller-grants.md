---
title: A manifest lists its caller grants
status: done
depends: [task-01-the-own-grants-are-asked-at-install.md]
layer: "sdk, server"
refs:
  - git://33683afcd - beorn's fork: `callerGrants`, its load check and the install line, in `packages/sdk/src/plugins/plugins.ts` and `packages/server/src/plugins.ts`
  - "[code://packages/sdk/src/plugins/plugins.ts#L300-L330](../../../../packages/sdk/src/plugins/plugins.ts#L300-L330) - `requiredGrants` and `listedGrant`, which the check reuses"
  - "[code://packages/sdk/src/plugins/plugins.ts#L860-L888](../../../../packages/sdk/src/plugins/plugins.ts#L860-L888) - the log line for a grant no catalogue entry lists"
---

## Objective

A manifest declares `callerGrants`, and the loader puts each one in `ahpd.grants` before it checks the registrations.
A manifest with the field that misses a grant its registrations need does not load, and the refusal names the grant.

## Files

- `UPDATE: packages/server/src/plugins.ts:628` - the reader takes `ahpd.callerGrants`, and refuses a wildcard in it.
- `UPDATE: packages/sdk/src/types/plugin.ts` - `callerGrants` on the manifest and on the loaded plugin.
- `UPDATE: packages/sdk/src/plugins/plugins.ts:860-888` - the fold advertises the declared grants, refuses `PLUGIN_GRANTS_UNDECLARED`, and reports a declared word nothing asks for.
- `UPDATE: packages/server/src/install.ts:729` - the install prints `Roles that use <name> must hold <grants>`.
- `UPDATE: packages/push/package.json` - `callerGrants`, `push:read`, `push:put` and `push:delete`.
- `UPDATE: packages/bot/package.json` - `callerGrants`, `bot:read`, `bot:put` and `bot:delete`.
- `UPDATE: packages/computer/package.json` - `callerGrants`, `computer:read`, `computer:put` and `computer:delete`.
- `UPDATE: packages/tasks/package.json` - `callerGrants`, `session:read`.
- `CREATE: packages/server/test/plugin-grants.test.ts` - the load check, the catalogue and the install line.
- `UPDATE: packages/server/test/plugin-contracts.test.ts` - the fixture manifests with the field.
- `UPDATE: docs/plugins/PLUGINS.md:1641` - the manifest row `callerGrants`.
- `UPDATE: docs/updates/v0_16.md` - one rc.2 line under Plugins.

## Steps

1. Read `git show 33683afcd -- packages/sdk packages/server/src/plugins.ts` in `/github/ahpd`, and copy its check.
2. Read `callerGrants` in the manifest reader, and refuse a wildcard in it.
3. Advertise each declared grant in `ahpd.grants` before the fold checks the registrations.
4. Refuse with `PLUGIN_GRANTS_UNDECLARED` a plugin whose registration needs a grant its declared list does not name.
5. Load a plugin with no field as today, and log one line with the whole list to paste.
6. Report a declared grant on a subject the plugin registers nothing on, and leave it out of `ahpd.grants`.
7. Print the caller list at install.
8. Copy beorn's lists into the push, bot, computer and tasks manifests, and check each against their registrations.
9. Write `plugin-grants.test.ts` from beorn's cases on ahpd's fixtures.

## Validation

- `plugin-grants.test.ts`: a manifest that misses a grant does not load, and the refusal names it.
- `plugin-grants.test.ts`: a manifest with no field loads, and the log line lists every grant.
- `plugin-grants.test.ts`: the reader refuses a wildcard.
- `plugin-grants.test.ts`: `ahpd.grants` leaves out a declared grant that nothing asks for.
- push, bot, computer and tasks load with their lists.
- The sdk and server suites pass through the test queue.

## Resume

Built on 2026-11-29. The reader takes `callerGrants`, the fold advertises the declared grants, and the load refuses `PLUGIN_GRANTS_UNDECLARED`, as in git://33683afcd. The install prints `Roles that use <name> must hold <grants>`, and the JSON answer has `declaredCallerGrants`. The push, bot, computer and tasks manifests declare beorn's lists. Each list matches what its plugin registers. bot's `bot:chat` is not in its list: `registerGrants` adds it, and no channel or method asks for it.

The refusal is in `loadOne` in `packages/server/src/plugins.ts`, where git://33683afcd has it, and not in the fold: the fold cannot drop one plugin. A refused plugin is closed with `abandon`, so its connections and closers end. The install cases are in `plugin-install.test.ts`, beside the install's own fake npm.

A plugin file inside a package takes that package's manifest by `nearestManifest`, and the loader is unchanged. The fixture `slow.mjs` sat in the computer package, so it took computer's `callerGrants` and the fold reported them. Softov chose to move it to `packages/computer/test/fixtures/slow/` with its own `plugin.json`. The case names that `plugin.json`, because the loader reads a `plugin.json` beside a file only when the file is in no plugin package. The operation fixture in `plugin-live.test.ts` declares `svc:restart` in its `plugin.json`, because its case expects no problem lines.

`answers nothing to bring back where the machine has committed nothing` in `computer-git-fetch.test.ts` failed once and passed on the next run. It reads every `ahpd-bringback-` folder in the system temp folder, and other computer test files make those folders at the same time. This task does not change it.

Each new case in `plugin-grants.test.ts`, and each new or changed case in `plugin-install.test.ts` and `plugin-contracts.test.ts`, fails with the task's source reverted.
