---
title: The working set keeps and undoes edits - implemented
date: 2026-12-02
refs:
  - git://faf6098bdedc8eebb2c1352f31dc44fb3e6cef05
  - "[code://packages/sdk/src/host/changesets.ts](../../../../packages/sdk/src/host/changesets.ts)"
  - "[code://packages/sdk/src/sessions/changes.ts](../../../../packages/sdk/src/sessions/changes.ts)"
  - "[code://packages/sdk/src/sessions/checkpoints.ts](../../../../packages/sdk/src/sessions/checkpoints.ts)"
---

A session advertises VS Code's Working Set: the agent's edits that the person has not accepted.
The person can keep a file or a range, and undo only the agent's hunks.

## What was built

- [`code://packages/sdk/src/host/changesets.ts`](../../../../packages/sdk/src/host/changesets.ts) - the Working Set at `<session>/changeset/working-set`, after Session Changes and out of a chat's catalogue. A folder that is not a git repository has one too.
- [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts) - `gitChanges` keeps each session's unkept edits by resolved path, and folds a person's change between turns into the baseline. A row's baseline and current file are served from `ahp-edit://`.
- `accept-changes` keeps a file or the hunks a range touches. It records them under `refs/agents/<session>/kept`, or in the session's row outside a repository, so undoing the session leaves them.
- `discard-changes` on the Working Set undoes only the agent's hunks since the last keep. It refuses a hunk that a later change overlaps, and asks no confirmation, as VS Code does.
- A file the session created is removed, and the `discarded` answer tells the agent on its next turn.
- `discard-changes` on Uncommitted puts one file back as HEAD has it. The ids `discard` and `revert` stay advertised, since ahpapp checks for `revert`.
- [`code://packages/sdk/src/sessions/checkpoints.ts`](../../../../packages/sdk/src/sessions/checkpoints.ts) and [`code://docs/sdk/SESSIONS.md`](../../../../docs/sdk/SESSIONS.md) - the keeps leave with the checkpoints, and *The Working Set* describes it.

## Verified

- `changes-working-set.test.ts` (3), `changes-working-set-accept.test.ts` (5), `changes-working-set-discard.test.ts` (5), `changes-review.test.ts` (10) and `pullrequest.test.ts` (9).
- Typecheck, boundary, and the sdk, server and computer suites pass.
- `check-windows` was not run.

## Departures from the plan

- The Working Set's Discard Changes lost its confirmation, since VS Code asks none. The Uncommitted one is resource-scoped, as in VS Code.
- Two tests that pin a session's changeset list now include the Working Set.

## Left for later

- The scope is advertised only when the session has captured a turn. A restart with no new edit advertises none, the risk the plan accepted.
