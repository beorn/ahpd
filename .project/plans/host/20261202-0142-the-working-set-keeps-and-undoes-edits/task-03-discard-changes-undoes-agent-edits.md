---
title: Discard Changes undoes the agent's edits
status: done
depends: [task-02-accept-changes-keeps-a-file.md]
layer: "sdk sessions"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L2011-L2046](../../../../packages/sdk/src/sessions/changes.ts#L2011-L2046) - `revert` and its `discarded` answer"
  - "[code://packages/sdk/src/host/tooling.ts#L3152-L3170](../../../../packages/sdk/src/host/tooling.ts#L3152-L3170) - how the agent hears of an undo"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L150 - the Working Set discard
---

## Objective

`discard-changes` on a file or a range of the Working Set undoes only the agent's edits since the last keep.
Kept edits and the person's own changes stay, and a file the session created is removed.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:416-541` - `DISCARD_CHANGES`: id `discard-changes`, label "Discard Changes", scopes `resource` and `range`, on the Working Set.
- `UPDATE: packages/sdk/src/sessions/changes.ts:2011-2046` - the run: reverse the agent's hunks since the keep, or the hunks a range touches, on the file as it is now.
- `CREATE: packages/sdk/test/changes-working-set-discard.test.ts` - a file, a range, a person's change, a kept edit, a created file and a stale nonce.

## Steps

1. Declare the operation on the Working Set scope.
2. Reverse each agent hunk since the keep on the file now, leaving the person's lines in place.
3. Refuse a hunk that a later change overlaps, naming the file.
4. Remove a file the session created, with its later changes.
5. Answer `discarded` for each file, so `discardedNotes` tells the agent.
6. Write the cases.

## Validation

- `changes-working-set-discard.test.ts`: the person's added line stays after a discard.
- `changes-working-set-discard.test.ts`: a kept hunk stays, and the hunk after the keep goes.
- `changes-working-set-discard.test.ts`: a created file is gone, and the next turn's instructions name it.
- Run the sdk suite through the test queue. It passes.

## Resume

- **Done so far:** the Working Set advertises `discard-changes`, "Discard Changes", on a file and on a range. A file target reverses every agent hunk since the keep on the file as it is now; a range target reverses only the hunks it touches. A line the person added stays, a hunk already accepted stays, and a hunk a later change overlaps is refused by name. A file the session created is removed, and the `discarded` answer tells the agent on its next turn. `changes-working-set-discard.test.ts` passed 5 of 5.
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** a discard writes the file's baseline into the keeps store, so a restart does not list the undone hunks again. The created-file path removes the file and needs no keep.
