---
title: This Turn undoes only its edits
status: done
depends: []
layer: "sdk sessions"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L1857-L1880](../../../../packages/sdk/src/sessions/changes.ts#L1857-L1880) - the turn scope's operations"
  - "[code://packages/sdk/src/sessions/changes.ts#L2011-L2046](../../../../packages/sdk/src/sessions/changes.ts#L2011-L2046) - the run"
---

## Objective

This Turn offers `discard-changes` on a file of the chat's latest turn.
It reverses that turn's captured hunks on the file now, and keeps every other change.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:1857-1880` - `discard-changes` on the latest turn's scope, beside `revert`.
- `UPDATE: packages/sdk/src/sessions/changes.ts:2011-2046` - the run reuses the Working Set's reversal on the turn's hunks, and marks them undone.
- `CREATE: packages/sdk/test/changes-turn-discard.test.ts` - a person's line, an overlap, another chat's edit, a created file, and an older turn.

## Steps

1. Offer the operation only on the scope of the chat's latest turn.
2. Reverse the turn's hunks on the file now with the Working Set's function.
3. Refuse a file whose hunk a later edit overlaps, and leave it untouched.
4. Refuse a file another chat of the session also edited.
5. Remove a file the turn created.
6. Mark the hunks undone, so the file leaves This Turn and Session Changes.
7. Answer `discarded`, so the agent hears of the undo.
8. Write the cases.

## Validation

- `changes-turn-discard.test.ts`: the person's line stays and the agent's hunk goes.
- `changes-turn-discard.test.ts`: an older turn's scope does not list the operation.
- `changes-turn-discard.test.ts`: the host refuses the overlap and the other chat's file, and leaves each file as it was.
- Run the sdk suite through the test queue. It passes.

## Resume

Built on 2026-12-02. `DISCARD_CHANGES_TRACKED` is offered beside `REVERT` on a turn scope, only when the turn is the latest of the chat whose tool made it. `discardTurn` reverses the turn's captured sides with the Working Set's `reverseHunks`, refuses an overlapping person's change and a file another chat of the session edited, removes a file the turn created, and answers `discarded`. The turn's capture is forgotten in both the session's map and the chat's own, and the path is marked in `discardedPaths`, so Session Changes reads the tracker rather than the checkpoint that still holds the turn. `observe` records `turnChat` and clears that mark on a new edit. The source does not receive the chat for a turn scope, so `turnChat` is what `latestTurnOf` reads. `changes-review.test.ts` now expects `discard-changes` on `turn/t1`. Tests in `changes-turn-discard.test.ts` pass.
