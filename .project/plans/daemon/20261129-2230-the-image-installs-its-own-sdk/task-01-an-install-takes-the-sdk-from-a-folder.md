---
title: An install takes the sdk from a folder
status: implemented
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/install.ts#L137-L149](../../../../packages/server/src/install.ts#L137-L149) - `pinned`"
  - "[code://packages/server/src/install.ts#L504-L515](../../../../packages/server/src/install.ts#L504-L515) - `daemonsSdk`"
  - "[code://packages/server/src/install.ts#L440-L455](../../../../packages/server/src/install.ts#L440-L455) - `pluginRoot`, the pattern to follow"
  - "[code://packages/server/test/plugin-install.test.ts#L370-L400](../../../../packages/server/test/plugin-install.test.ts#L370-L400) - the cases to add to"
---

## Objective

When `AHPD_SDK_FOLDER` is set, every plugin install and update gives npm the sdk as `@ahpd/sdk@file:<folder>/ahpd-sdk-<sdk>.tgz`.

## Files

- `UPDATE: packages/server/src/install.ts:504-515` - `daemonsSdk` reads `AHPD_SDK_FOLDER`, and its comment says why the image sets it.
- `UPDATE: packages/server/test/plugin-install.test.ts` - cases for the folder spec, the missing file and the empty variable.

## Steps

1. Read `AHPD_SDK_FOLDER` in `daemonsSdk`, in the form of `pluginRoot`.
2. Give npm `@ahpd/sdk@file:<folder>/ahpd-sdk-<sdk>.tgz` when the variable holds a folder and `sdk` names a version.
3. Stop before npm runs when that file does not exist, with its path in the reason.
4. Keep `pinned(SDK, sdk)` when the variable is unset or empty.
5. Add a case for each of the three steps to `plugin-install.test.ts`, for an install and for an update.
6. Run `packages/server/test/plugin-install.test.ts` through the test queue.
7. Run `pnpm -s typecheck` under the typecheck lock.

## Validation

- An install with the variable set passes the `file:` spec to npm, before `--`.
- An update with the variable set passes the same spec in both of its npm calls.
- A missing file stops the install with its path, and npm is not run.
- With the variable unset, every npm argument is as before.

## Resume

- Built on 2026-11-29: `daemonsSdk` reads `AHPD_SDK_FOLDER`, once per install or update, before npm runs.
- `plugin-install.test.ts` passes, 111 cases with 4 new ones.
