---
title: Uncommitted offers one Discard Changes on a file
status: done
depends: []
layer: "sdk sessions"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L649-L663](../../../../packages/sdk/src/sessions/changes.ts#L649-L663) - `DISCARD`, which becomes changeset-only"
  - "[code://packages/sdk/src/sessions/changes.ts#L2936-L2943](../../../../packages/sdk/src/sessions/changes.ts#L2936-L2943) - the Uncommitted list that keeps it"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L458-L475](../../../../packages/sdk/src/host/resourcemethods.ts#L458-L475) - where a target's kind is checked against the scopes"
---

## Objective

On Uncommitted, `discard` declares the whole changeset alone, so a file's operations hold one Discard Changes, `discard-changes`, and the changeset still offers `discard`.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:649-663` - `DISCARD` declares `changeset` alone, and its description says every change.
- `UPDATE: packages/sdk/src/sessions/changes.ts:2936-2943` - the Uncommitted list keeps `DISCARD`; no separate list is built for a file target.
- `UPDATE: packages/sdk/test/changes-review.test.ts:314-347` - a file holds one Discard Changes, the changeset holds `discard`, and each id restores its own target.
- `UPDATE: packages/sdk/test/changes-uris.test.ts:561-583` - both file-target cases run `discard-changes`.
- `UPDATE: packages/sdk/test/commit.test.ts:374-405` - the resource-target cases run `discard-changes`.
- `UPDATE: packages/sdk/test/commit.test.ts:510-565` - one act is offered per target, and the file cases run `discard-changes`.
- `UPDATE: packages/sdk/test/changes-editing.test.ts:95` - the nonce case runs `discard-changes`.
- `UPDATE: packages/sdk/test/changes-submodule.test.ts:91` - the submodule case runs `discard-changes`.
- `UPDATE: .project/pending/ahp-1-1-checks.mjs:167` - the nonce check runs `discard-changes`.
- `UPDATE: docs/sdk/SESSIONS.md:178` - Uncommitted offers `discard-changes` on a file and `discard` on the whole changeset.
- `UPDATE: docs/sdk/AHP.md:1013-1019` - `discard` takes the whole changeset on Uncommitted, and `discard-changes` takes the file.
- `UPDATE: .project/specs/git-and-changes.md:37` - the operation list says which id takes a file and which the changeset.
- `UPDATE: docs/updates/v0_17.md:17` - the note names the split.
- `DELETE: .project/problems/a-changed-file-offers-discard-changes-twice.md` - the fix is here, so the problem is closed.

## Steps

1. Set `DISCARD`'s `scopes` to `['changeset']` and word its description for every change.
2. Keep `DISCARD` in the Uncommitted list; change no other scope's list.
3. Rewrite the ids test so a file's `resource`-scoped operations hold exactly one operation labelled Discard Changes, with id `discard-changes`.
4. Assert the changeset still holds `discard`, which restores every change; `discard-changes` restores one file.
5. Run every file-target case in `changes-uris`, `commit`, `changes-editing` and `changes-submodule` as `discard-changes`.
6. Update the two docs pages, the spec and the update note.
7. Delete the problem file.
8. Run `pnpm typecheck`, `pnpm boundary`, `node tools/schema.mjs` and `node tools/test-run.mjs packages/sdk`.

## Validation

- `changes-review.test.ts`: a file on Uncommitted holds one operation labelled Discard Changes, with id `discard-changes`.
- The case fails before the change: two resource-scoped operations carry that label.
- `changes-review.test.ts`: the Uncommitted list still holds `discard`, which restores every change, and `discard-changes` restores one file.
- `changes-uris.test.ts`, `commit.test.ts`, `changes-editing.test.ts` and `changes-submodule.test.ts`: every file-target case passes as `discard-changes`.
- `pnpm typecheck`, `pnpm boundary`, `node tools/schema.mjs` and `node tools/test-run.mjs packages/sdk` pass.

## Resume

Done 2026-12-08.
`DISCARD` declares `changeset` alone and the Uncommitted list still offers it.
The file cases in four test files and one pending check now run `discard-changes`.
The offer test fails with the old scopes, as the plan requires.
`pnpm typecheck`, `pnpm boundary`, `node tools/schema.mjs` and the sdk suite pass; the suite needs `ANTHROPIC_API_KEY` unset in this shell, because two auth cases read it from the environment.
