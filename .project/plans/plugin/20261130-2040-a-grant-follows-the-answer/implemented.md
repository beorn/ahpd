---
title: A grant follows the answer - implemented
date: 2026-11-30
refs:
  - git://6d27ae814
  - "[code://packages/server/src/install.ts#L927-L942](../../../../packages/server/src/install.ts#L927-L942) - `refuseUnheld`, the 403 for a grant the caller does not hold"
  - "[code://packages/server/src/commands/plugin.ts#L172-L183](../../../../packages/server/src/commands/plugin.ts#L172-L183) - `grantorOf`, what a served caller may grant"
  - "[code://packages/server/src/plugins.ts#L1637-L1652](../../../../packages/server/src/plugins.ts#L1637-L1652) - the entry's grants only, and the load line"
---

A plugin now holds a grant only when a person wrote it into its entry. A served install with `grant: true` writes only the grants its caller holds, and answers 403 naming the others with nothing granted. An entry with no `grants` holds none on any host. The loader names the grants the manifest asks for and the command that writes them. An update grants nothing to a package that failed its check and that npm could not put back.

## What was built

- [`code://packages/server/src/install.ts#L927-L942`](../../../../packages/server/src/install.ts#L927-L942) - `refuseUnheld` throws `HttpError(403)` naming each refused grant and the package. `installPlugins` calls it after the entry is enabled and before `addPluginGrants`. `updatePlugins` calls it before `addPluginGrants` too, and the error carries `moved`.
- [`code://packages/server/src/install.ts#L1222-L1224`](../../../../packages/server/src/install.ts#L1222-L1224) - the grant comparison of an update skips a package in `unput`.
- `InstallOptions.mayGrant` and `UpdateOptions.mayGrant` in [`code://packages/server/src/install.ts`](../../../../packages/server/src/install.ts) - absent at the terminal and for the deployment token.
- [`code://packages/server/src/commands/plugin.ts#L172-L183`](../../../../packages/server/src/commands/plugin.ts#L172-L183) - `grantorOf` reads `context.request?.actor`. The served install and update pass it as `mayGrant`, and both rethrow an `HttpError` so the 403 is not turned into a 400.
- [`code://packages/server/src/plugins.ts#L1637-L1652`](../../../../packages/server/src/plugins.ts#L1637-L1652) - the auto-grant is gone. One problem line per plugin names the manifest's grants that the entry does not hold, and `ahpd plugin install --grant <source>`.
- [`docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - the connection section and the `grants` row say an entry with no `grants` holds none on any host, and the served 403.
- [`docs/updates/v0_16.md`](../../../../docs/updates/v0_16.md) - a new `## 0.16.0 - unreleased` section with three Plugins lines.
- [`packages/server/test/plugin-install-grants.test.ts`](../../../../packages/server/test/plugin-install-grants.test.ts) - the served install and update cases, with npm faked through `vi.mock`.

## Verified

- `packages/server/test/plugin-install-grants.test.ts` 6 passed.
- `packages/server/test/plugin-install.test.ts` 112 passed. On the old code the new put-back case fails with the grant written.
- `packages/server/test/plugin-connect.test.ts` 10 passed, with the new case for a string entry on a host with no users.
- One run of `packages/server/test packages/push packages/webhook packages/bot` through the shared queue: 2556 passed, 2 skipped, 6 failed. The six failures were push and webhook loads that expected no problem line; after the fix below, `packages/push` and `packages/server/test/plugin-contracts.test.ts` passed 90 of 90.
- `pnpm typecheck` passed, and `pnpm boundary` passed. The repository has no `lint` script.

## Departures from the plan

- Task 02 names the loader suite with `rg -ln "ahpd.grants" packages/server/test`, which does not find it. The suite that relied on the auto-grant is `packages/server/test/plugin-connect.test.ts`. Its cases now give the fixture's entry the manifest's grants, and the new case uses that fixture's session grants in place of `terminal:write`.
- The new load line also broke `packages/push/test/provider.test.ts`, `packages/push/test/push-commands.test.ts` and `packages/server/test/plugin-contracts.test.ts`, which the plan does not list. Their entries now carry the manifest's grants, as `--grant` writes them.
- A served `plugin update` is `deploymentTokenOnly`, so no person reaches it and `mayGrant` is always absent there. The update's two cases are tested on `updatePlugins` with `mayGrant`, and over HTTP as a person refused 403 and the deployment token writing the grant.
- Task 01 lists no docs. `docs/plugins/PLUGINS.md` and the 0.16.0 notes say the served 403, and the notes say the task 03 change.

## Left for later

- A served install refused 403 leaves the entry enabled in the file, as task 01 step 5 says. The daemon does not load it until the next `plugin apply` or restart.
- The load line is a warning alert on every host, also for an entry that lists fewer grants than its manifest on purpose.
