---
title: An undo keeps the person's own edits - implemented
date: 2026-12-02
refs:
  - git://89ee83f2a096ed010d7ec8cf3ea8e3369068797e
  - "[code://packages/sdk/src/sessions/changes.ts](../../../../packages/sdk/src/sessions/changes.ts) - the discard operation and its checks"
---

Discard Changes on Session Changes and on This Turn now undoes only the agent's edits to a file.
The person's own changes to that file stay, as they do in the Working Set.

## What was built

- [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts) - `discard-changes` on both scopes reverses the agent's captured hunks on the file as it is now, through the Working Set's shared reversal.
- The same file refuses an overlap with a later edit, a file another chat also edited, and a Session Changes undo while a turn runs. It removes a file the session created.
- Session Changes skips a turn already undone and refuses a rename. This Turn is offered on the latest turn only.
- [`code://docs/sdk/SESSIONS.md`](../../../../docs/sdk/SESSIONS.md) and the 0.17 notes describe it.

## Verified

- [`code://packages/sdk/test/changes-turn-discard.test.ts`](../../../../packages/sdk/test/changes-turn-discard.test.ts) and [`code://packages/sdk/test/changes-review.test.ts`](../../../../packages/sdk/test/changes-review.test.ts) cover the two scopes.
- The sdk suite and `check-windows` pass.

## Departures from the plan

- A discard removes a file whose edit started empty only when git does not track it, in the Working Set too. A tracked empty file such as `__init__.py` is written back empty. The review found it.
- This Turn refuses an older turn a client asks for, though it offers the operation on the latest turn alone. The review found it. Two cases cover both.

## Left for later

- `revert` stays beside `discard-changes` - see [deferred.md](deferred.md).
