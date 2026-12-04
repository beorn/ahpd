---
title: A session row keeps its creation
status: done
depends: []
layer: "sdk"
refs:
  - git://5f66d2481 - beorn's branch: `SessionCreation` in the session row
  - git://51ac11aea - beorn's branch: a phase moves only after its commit
  - git://0980d28de - beorn's branch: a refused commit still lets the other rows write
  - "[code://packages/sdk/src/types/sessions.ts#L233](../../../../packages/sdk/src/types/sessions.ts#L233) - `SessionStore`"
  - "[code://packages/sdk/src/sessions/sessions.ts#L687](../../../../packages/sdk/src/sessions/sessions.ts#L687) - `fileSessions`"
---

## Objective

A session row holds a `SessionCreation`, and `SessionStore.commit(id)` answers once that row is on disk.

## Files

- `UPDATE: packages/sdk/src/types/sessions.ts:233` - `SessionCreation`, and `creation`, `setCreation` and `commit` on `SessionStore`.
- `UPDATE: packages/sdk/src/sessions/sessions.ts:687` - `fileSessions` keeps the creation in the row and commits it, on #473's row design.
- `UPDATE: packages/sdk/src/sessions/sessions.ts` - `memorySessions` keeps it, and its commit answers at once.
- `UPDATE: packages/sdk/test/sessions.test.ts` - the creation and the commit cases.
- `UPDATE: docs/plugins/PLUGINS.md` - the store contract.

## Steps

1. Read `git show 5f66d2481 51ac11aea 0980d28de` in `/github/ahpd` with the `beorn` remote.
2. Add `SessionCreation` with `phase`, `initialPrompt` and the request fields, as beorn's type.
3. Add `creation`, `setCreation` and `commit` to `SessionStore`.
4. Keep the creation in the row in `fileSessions`, and keep a damaged row as #473 does.
5. Make `commit(id)` answer after the write, and keep unwritten changes for a retry when it fails.
6. Let the other rows write when one commit fails.
7. Add the same to `memorySessions`.
8. Copy beorn's store cases onto main's fixtures.

## Validation

- `sessions.test.ts`: a creation survives a reopen of the store.
- `sessions.test.ts`: a refused commit rejects, keeps the change, and leaves the other rows written.
- `sessions.test.ts`: #473's damaged-row cases still pass.
- The sdk suite passes through the test queue.

## Resume

`SessionCreation` and `creation`, `setCreation` and `commit` are on `SessionStore`, in `memorySessions` and `fileSessions`. A bad creation marks the row damaged, and a refused commit rejects and keeps the change. Tests in `sessions.test.ts` pass.
