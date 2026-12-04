---
title: A plugin start is reserved first
status: done
depends: [task-01-a-session-row-keeps-its-creation.md]
layer: "sdk"
refs:
  - git://3688788f2 - beorn's branch: the creation is committed before the mapping and the backend start
  - git://7ba84fa89 - beorn's branch: a reserved session's owner is read without a restore
  - git://ecb6f8366 - beorn's branch: the creation row's default chat
  - "[code://packages/sdk/src/host/automations.ts#L849-L866](../../../../packages/sdk/src/host/automations.ts#L849-L866) - the start and its `named` call"
  - "[code://packages/sdk/src/types/plugin.ts#L1280-L1306](../../../../packages/sdk/src/types/plugin.ts#L1280-L1306) - `startSession`"
---

## Objective

A plugin's start writes a `reserved` row before `named` is called, waits for `named`, and starts no backend when `named` rejects.

## Files

- `UPDATE: packages/sdk/src/types/plugin.ts:1280-1306` - `named` may answer a promise, and the contract says what a rejection does.
- `UPDATE: packages/sdk/src/host/automations.ts:849-866` - the reservation, the awaited `named`, and each phase after its commit.
- `UPDATE: packages/sdk/src/plugins/plugins.ts:1820` - the start passes the callback through.
- `UPDATE: packages/sdk/test/plugin-start-session.test.ts` - the reservation cases.
- `UPDATE: packages/sdk/test/plugin-session-owner.test.ts` - a reserved session's owner.

## Steps

1. Read `git show 3688788f2 7ba84fa89 ecb6f8366` in `/github/ahpd`.
2. Write the row with phase `reserved` and the request, and commit it before the call to `named`.
3. Wait for `named`, and stop the start with no backend when it rejects.
4. Move the phase to `admitted` and then `complete` only after each commit.
5. Mark the first prompt `pending`, then `admitted` as the host sends it, and `settled` when its turn ends.
6. Answer a reserved session's owner to its plugin without a restore.
7. Copy beorn's start cases onto main's fixtures.

## Validation

- `plugin-start-session.test.ts`: a `named` that rejects makes no backend.
- `plugin-start-session.test.ts`: the row is `reserved` while `named` runs.
- `plugin-start-session.test.ts`: the row is `complete` after the start.
- The sdk suite passes through the test queue.

## Resume

`beginSession` writes the `reserved` row and commits it before `named`, awaits `named`, then moves the phase to `admitted` and `complete`, and the first prompt to `admitted` and `settled`. A rejecting `named` makes no backend and leaves the row reserved. `plugin-start-session.test.ts` and `plugin-session-owner.test.ts` pass.
