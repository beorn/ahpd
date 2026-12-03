---
title: The old ids stay advertised
status: done
depends: [task-03-discard-changes-undoes-agent-edits.md]
layer: "sdk sessions, docs"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L1857-L1880](../../../../packages/sdk/src/sessions/changes.ts#L1857-L1880) - `operations`, per scope"
  - "[code://UPSTREAM.md#L81-L83](../../../../UPSTREAM.md#L81-L83) - Pass 8's Changesets box"
  - "file:///github/ahpapp/src/useSession.ts - ahpapp's `revert` check, line 588"
---

## Objective

Uncommitted offers `discard-changes` beside `discard`, and both restore the file from Git.
`discard` and `revert` stay in the lists until ahpapp moves to the new ids, and `UPSTREAM.md` maps the ids.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:1857-1880` - Uncommitted lists `discard-changes` beside `discard`; `revert` stays on Session and This Turn.
- `UPDATE: packages/sdk/src/sessions/changes.ts:2011-2046` - `discard-changes` on Uncommitted runs the same restore as `discard`.
- `UPDATE: UPSTREAM.md:81-83` - the Changesets box: the id table, and the aliases with the reason they stay.
- `UPDATE: packages/sdk/test/changes-review.test.ts` - both ids on Uncommitted, and `revert` still listed on Session.
- `UPDATE: docs/sdk/SESSIONS.md` - the Working Set, its two operations, and the aliases.
- `UPDATE: docs/updates/v0_17.md` - one line in the 0.17 notes.

## Steps

1. Add `discard-changes` to Uncommitted, sharing `discard`'s restore.
2. Leave `discard` and `revert` in their lists.
3. Write a comment at the two old ids that names ahpapp's check as the reason they stay.
4. Write the id table into the Pass 8 Changesets box, and tick it.
5. Add the cases, the docs paragraph and the notes line.

## Validation

- `changes-review.test.ts`: Uncommitted lists both ids, and each restores the file.
- `changes-review.test.ts`: Session Changes still lists `revert`.
- Run the sdk suite through the test queue. It passes.

## Resume

- **Done so far:** Uncommitted offers `discard-changes` beside `discard`, both running `discard`'s restore from Git, and `revert` stays on Session Changes and This Turn. `discard` and `revert` carry a comment naming ahpapp's `useSession.ts:588` check as the reason they stay. The Pass 8 box in `UPSTREAM.md` lists the ids and is ticked, `SESSIONS.md` has *The Working Set*, and the 0.17 notes have a line. `changes-review.test.ts` passed 10 of 10, and `pullrequest.test.ts` passed 9 of 9 with the new id in its lists.
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** `operations` on Uncommitted lists `discard` and then `discard-changes`; a test that compares the whole list must include both.
