---
title: x-ahpd/version answers every caller
status: done
depends: []
layer: "packages/server"
refs:
  - "[code://packages/server/src/commands/update.ts](../../../../packages/server/src/commands/update.ts) - `versionMethod`"
  - "[code://packages/server/test/host-update-method.test.ts](../../../../packages/server/test/host-update-method.test.ts) - the method cases"
---

## Objective

Any connection learns the running version, npm's latest and whether it may update.

## Files

- `UPDATE: packages/server/src/commands/update.ts` - add `versionMethod`.
- `UPDATE: packages/server/src/commands/run.ts` - serve `x-ahpd/version`.
- `UPDATE: packages/server/test/host-update-method.test.ts` - add its cases.
- `UPDATE: docs/server/UPGRADE.md` - *A newer version in a client*.
- `UPDATE: docs/updates/v0_17.md` - the rc.3 note.
- `UPDATE: .project/specs/daemon.md` - *A client sees a newer version*.

## Steps

1. Read `update.json` when the check is on, and only for this package's name.
2. Answer `current`, `latest`, `checkedAt`, `newer` and `mayUpdate`.

## Validation

- The method's 4 cases pass: a person, the root, an old or foreign latest, and the check off.

## Resume

Done.
