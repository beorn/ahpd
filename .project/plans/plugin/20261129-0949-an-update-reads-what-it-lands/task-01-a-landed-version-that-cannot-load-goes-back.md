---
title: A landed version that cannot load goes back
status: implemented
depends: []
layer: "server"
refs:
  - git://86b6953a3 - beorn's fork: the read after npm, the restore, and their cases in `plugin-install.test.ts` and `server-update.test.ts`
  - "[code://packages/server/src/install.ts#L978-L1084](../../../../packages/server/src/install.ts#L978-L1084) - `updatePlugins`"
---

## Objective

After npm moves a package, `updatePlugins` reads its landed manifest with `manifestGrants`.
A landed version that the loader would refuse goes back to the version it moved from, and the update names the reason.

## Files

- `UPDATE: packages/server/src/install.ts:978-1084` - the read after each move, and the restore of the old version.
- `UPDATE: packages/server/src/install.ts:940` - `Moved` carries a refusal reason.
- `UPDATE: packages/server/test/fixtures/npm-fake/npm` - a landed package whose manifest the loader refuses.
- `UPDATE: packages/server/test/plugin-install.test.ts` - the restore cases.
- `UPDATE: packages/server/test/server-update.test.ts` - the answer of `ahpd plugin update`.
- `UPDATE: packages/server/test/plugins-channel.test.ts` - the served update's answer.
- `UPDATE: docs/plugins/PLUGINS.md` - the update section says it reads what it lands.

## Steps

1. Read `git show 86b6953a3 -- packages/server` in `/github/ahpd`, and copy its read and its restore.
2. Read each moved package's `package.json` with `manifestGrants` after npm answers.
3. Treat a package with no `ahpd` field, an unreadable `package.json`, or a refused list as one that cannot load.
4. Put back the version it moved from, by the path a refused list uses, and name the reason.
5. Read nothing for a call that moved nothing.
6. Copy beorn's cases onto ahpd's fixtures.

## Validation

- `plugin-install.test.ts`: an update that lands a wildcard in `ahpd.grants` keeps the old version, and the answer names the reason.
- `plugin-install.test.ts`: an update that lands a good version keeps it.
- `server-update.test.ts` and `plugins-channel.test.ts`: both doors answer the refusal.
- The server suite passes through the test queue.

## Resume

Implemented on 2026-11-29, from beorn's `86b6953a3`.

- `updatePlugins` reads each package npm moved once, when its version differs from the one before the call. It uses `manifestIn` and `manifestGrants`, and treats an unreadable `package.json`, no `ahpd` field, or a refused `grants`/`callerGrants` list as a version that cannot load.
- A version that cannot load goes back through `putBack`, the same install-or-uninstall path the marketplace list already used. The answer names the reason and says the version was put back. A call that moved nothing reads no manifest, and a package npm left at the version it was reads none either.
- A put-back that fails is kept out of the `moved` list on the thrown error. The caller does not reload a package it could not restore. That is how a refusal reads: the reason is in the error message, and `moved` carries only the reloadable packages. `Moved` itself gained no field.
- Taken from beorn: the read after each move, the restore of the old version, and his cases. Left out: his ticket numbers and `@cto` mentions.
- The fixture `npm-fake/npm` now lands an exact version when an update names one last, so a put-back can be seen. The real install path is unchanged.
- Tests: `plugin-install.test.ts` 102 passed, `plugins-channel.test.ts` 58 passed, `server-update.test.ts` 25 passed, and `server-cli-verbs.test.ts` 27 passed. The server suite passed 2050 tests, with 2 skipped.
- On the old code the new refusal cases in all four files fail. The two guards in `plugin-install.test.ts` pass on the old code too. They assert that a package npm left where it was is not read, and the old code never reads anything.
