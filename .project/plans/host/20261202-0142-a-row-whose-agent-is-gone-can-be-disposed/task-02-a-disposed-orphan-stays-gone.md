---
title: A disposed orphan stays gone
status: done
depends: [task-01-a-setting-disposes-an-orphan-row.md]
layer: "sdk session store, catalogue, subscribe"
refs:
  - "[code://packages/sdk/src/types/sessions.ts#L685-L692](../../../../packages/sdk/src/types/sessions.ts#L685-L692) - `SessionStore.forget`, beside which the mark goes"
  - "[code://packages/sdk/src/sessions/sessions.ts#L687](../../../../packages/sdk/src/sessions/sessions.ts#L687) - `fileSessions`, the store on disk"
  - "[code://packages/sdk/src/sessions/sessions.ts#L58](../../../../packages/sdk/src/sessions/sessions.ts#L58) - `memorySessions`, the store in memory"
  - "[code://packages/sdk/src/host/catalogue.ts#L1318-L1350](../../../../packages/sdk/src/host/catalogue.ts#L1318-L1350) - where the listings' rows are gathered and chat ids are claimed"
  - "[code://packages/sdk/src/host/snapshots.ts#L663-L670](../../../../packages/sdk/src/host/snapshots.ts#L663-L670) - the subscribe refusal"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1327](../../../../packages/sdk/src/host/sessionmethods.ts#L1327) - `createSession`"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L871](../../../../packages/sdk/src/host/vscodemethods.ts#L871) - `vscode/importSession`"
---

## Objective

A row disposed as an orphan leaves a mark in the session store.
No listing brings the row or one of its chats back, and a subscribe to it is refused before any backend is asked.
A session made again on a marked id clears the mark.

## Files

- `UPDATE: packages/sdk/src/types/sessions.ts:685-692` - `mark`, `marked` and `unmark` on `SessionStore`, optional as `damaged` is.
- `UPDATE: packages/sdk/src/sessions/sessions.ts:687` - the file store keeps the marks in `unlisted.json` beside the rows.
- `UPDATE: packages/sdk/src/sessions/sessions.ts:58` - the memory store keeps them in a set.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:809-945` - the orphan branch marks the session id, `sessionBackendId` and every chat's `backendId` before the forget.
- `UPDATE: packages/sdk/src/host/catalogue.ts:1318-1350` - a listed row whose id is marked is dropped before any other reading.
- `UPDATE: packages/sdk/src/host/snapshots.ts:663-670` - a subscribe to a marked id is `SessionNotFound` before `restoreSession`.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1327` - a session made on a marked id clears the mark.
- `UPDATE: packages/sdk/src/host/vscodemethods.ts:871` - an import of a marked conversation clears the mark.
- `UPDATE: packages/sdk/test/session-delete.test.ts` - the cases that the row stays gone.
- `UPDATE: packages/sdk/test/sessions.test.ts` - the file store keeps a mark across a reload.

## Steps

1. Add `mark(ids)`, `marked(id)` and `unmark(id)` to `SessionStore`, each optional.
2. Write the marks of `fileSessions` to `unlisted.json` in the store's folder, and read them at load.
3. Skip `unlisted.json` where the store reads its row files.
4. In the orphan branch, collect the session id, `sessionBackendId` and every chat's `backendId` before the forget.
5. Mark them all, then forget the row as task 01 does.
6. In the catalogue, drop an offered row with a marked id, before the claim of backend ids.
7. In the subscribe path, refuse a marked id with `SessionNotFound` before `unavailableProvider` and `restoreSession`.
8. Clear the mark where `createSession` and `vscode/importSession` make a session on that id.

## Validation

- After an orphan dispose, a loaded agent that lists the same conversation id adds no row.
- After an orphan dispose of a session with a peer chat, the chat's conversation adds no row.
- A subscribe to the disposed id gets `SessionNotFound`, and no agent's `transcript` or `find` runs.
- The mark survives a reload of the file store.
- An import of the marked conversation makes a session, and clears the mark.
- `node tools/test-run.mjs packages/sdk/test/session-delete.test.ts packages/sdk/test/sessions.test.ts` passes.

## Resume

The mark is an optional `mark`, `marked` and `unmark` on `SessionStore`, held in a set by both stores.
The file store writes `unlisted.json` at once, beside the rows, and skips it when it reads them.
The orphan branch marks the session id, `sessionBackendId` and every chat `backendId` before the forget.
The catalogue drops a marked offered row, and subscribe refuses one before `restoreSession`.
`createSession` and `vscode/importSession` clear the mark where they make a session.
Cases were added to `session-delete.test.ts` for the row, a peer chat, the subscribe and the import, and to `sessions.test.ts` for a reload.
Both files pass, as do `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary`.
`vscode/importSession` cannot make a session of an id the store no longer holds, so its unmark runs only where an import already succeeds.
