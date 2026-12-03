---
title: Session Changes undoes only the agent's edits
status: todo
depends: [task-01-this-turn-undoes-only-its-edits.md]
layer: "sdk sessions, docs"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L1857-L1880](../../../../packages/sdk/src/sessions/changes.ts#L1857-L1880) - the session scope's operations"
  - "[code://packages/sdk/src/sessions/changes.ts#L2011-L2046](../../../../packages/sdk/src/sessions/changes.ts#L2011-L2046) - the run"
---

## Objective

Session Changes offers `discard-changes` on a file.
It reverses the edits of every turn that changed the file, newest first, and keeps changes made outside them.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:1857-1880` - `discard-changes` on the session scope, beside `revert`.
- `UPDATE: packages/sdk/src/sessions/changes.ts:2011-2046` - the run reverses each turn's hunks, newest turn first, and skips hunks already undone.
- `UPDATE: packages/sdk/test/changes-turn-discard.test.ts` - two turns on one file, a running turn, and a hunk undone before.
- `UPDATE: docs/sdk/SESSIONS.md` - what Discard Changes does on each changeset.
- `UPDATE: docs/updates/v0_17.md` - one line in the 0.17 notes.

## Steps

1. Refuse the operation while a turn runs in any chat of the session.
2. Reverse each turn's hunks on the file, newest turn first, with the shared function.
3. Skip a hunk an earlier undo already reversed.
4. Refuse a file another chat also edited, and a renamed file.
5. Remove a file the session created.
6. Write the cases, the docs and the notes line.

## Validation

- `changes-turn-discard.test.ts`: two turns' edits go, and the person's line between them stays.
- `changes-turn-discard.test.ts`: the host refuses the operation while a turn runs.
- Run the sdk suite through the test queue. It passes.

## Resume
