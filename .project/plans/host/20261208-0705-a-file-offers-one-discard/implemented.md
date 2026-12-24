---
title: A file on Uncommitted offers one Discard Changes - implemented
date: 2026-12-11
refs:
  - git://2cfaf4f4d - the merge of #716
  - "[code://packages/sdk/src/sessions/changes.ts](../../../../packages/sdk/src/sessions/changes.ts) - `DISCARD` and `DISCARD_CHANGES_GIT`"
---

A file on a session's Uncommitted changeset now shows one Discard Changes, `discard-changes`. The whole changeset keeps `discard`, the id ahpapp was written against. A client that sends `discard` with a file target is refused by the host's scope check.

## What was built

- [`code://packages/sdk/src/sessions/changes.ts#L657-L665`](../../../../packages/sdk/src/sessions/changes.ts#L657-L665) - `DISCARD` declares `scopes: ['changeset']`.
- [`code://packages/sdk/src/sessions/changes.ts#L674-L685`](../../../../packages/sdk/src/sessions/changes.ts#L674-L685) - `DISCARD_CHANGES_GIT`, the one `resource` discard on Uncommitted.
- `docs/sdk/AHP.md`, `docs/sdk/SESSIONS.md`, `.project/specs/git-and-changes.md` and `docs/updates/v0_17.md` - which id takes which target.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #716, merged 2026-12-08; all 18 CI checks passed.
- `packages/sdk/test/changes-review.test.ts`: the offer case lists one Discard Changes on a file and `discard` on the changeset, and fails with the old scopes.
- The file cases in `changes-uris.test.ts`, `changes-editing.test.ts`, `changes-submodule.test.ts` and `commit.test.ts` now run `discard-changes`.

## Departures from the plan

- none

## Left for later

- none
