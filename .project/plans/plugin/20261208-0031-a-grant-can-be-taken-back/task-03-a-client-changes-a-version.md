---
title: A client changes a plugin's version
status: done
depends: []
layer: "server, docs"
refs:
  - "[code://packages/server/src/pluginschannel.ts#L503-L575](../../../../packages/server/src/pluginschannel.ts#L503-L575) - the served install"
  - "[code://packages/server/src/install.ts#L623-L668](../../../../packages/server/src/install.ts#L623-L668) - `refuseNonPlugins` and `refuseUnfitting`"
  - "[code://packages/server/src/compat.ts](../../../../packages/server/src/compat.ts) - `fitsSdk`, beside `newestFitting`"
  - "[code://packages/server/src/pluginlist.ts#L600-L640](../../../../packages/server/src/pluginlist.ts#L600-L640) - `availablePlugins`"
---

## Objective

`x-ahpd/plugins/install` with `<package>@<version>` over a configured plugin keeps its entry and loads the new version with no restart.
A version that does not fit this daemon is refused before npm runs, and `available` marks each version with `fits`.

## Files

- `UPDATE: packages/server/src/compat.ts` - add `fitsSdk`, whether a range admits the daemon's sdk.
- `UPDATE: packages/server/src/install.ts:623-668` - refuse a named version that does not fit, and export `installedVersion`.
- `UPDATE: packages/server/src/pluginschannel.ts:503-575` - the install loads a configured plugin again when npm moved its version.
- `UPDATE: packages/server/src/pluginlist.ts:567-625` - each version in `available` carries `fits`.
- `UPDATE: packages/server/test/plugins-channel.test.ts` - four cases, and `listedHost` takes `sdk` and `run`.
- `UPDATE: docs/plugins/PLUGINS.md` - a named version, `fits`, and a version change from a client.
- `UPDATE: docs/updates/v0_17.md` - one line under *Plugins*.

## Steps

1. Read the served install over a configured plugin, and confirm `enableNames` leaves its entry as written.
2. Find that the apply sees no change, so the old code runs until a restart.
3. Snapshot each configured package's installed version before npm runs.
4. Pass the row's id to the apply when npm moved that version, as `update` does.
5. Write `fitsSdk` in `compat.ts`, with an unreadable range as not fitting.
6. Call `refuseUnfitting` in `refuseNonPlugins` for a named version, from the list or the registry.
7. Map each version in `availablePlugins` to carry `fits`.
8. Write the cases, the docs and the update line.

## Validation

- `plugins-channel.test.ts` passes, with four new cases.
- Each case fails with its rule off: no reload, no fit check, and `enableNames` writing a second entry.
- `node tools/test-run.mjs packages/server` passes.

## Resume

- **Done 2026-12-08:** an install over a configured plugin keeps its entry and loads a moved version again.
- **Done 2026-12-08:** a named version that does not fit is refused before npm runs, and `available` carries `fits`.
- **Found:** the entry was already kept, because `enableNames` writes nothing for a name it already holds. The new code did not run until a restart, which this task fixes.
- **Found:** a named version was not checked against the sdk.
- **Found:** npm installed it anyway, because of `--legacy-peer-deps`, and the loader refused it at the next load.
- **Found:** npm 12 saves `<name>@<version>` as `^<version>` in the plugin root's `package.json`. `update` installs `<name>@<newest fitting>`, so that range does not hold it back.
