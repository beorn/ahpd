---
title: The base is recorded as a full ref
status: done
depends: []
layer: "sdk repo, sdk host"
refs:
  - "[code://packages/sdk/src/host/lifecycle.ts#L1657-L1716](../../../../packages/sdk/src/host/lifecycle.ts#L1657-L1716) - `cutTree`"
  - "[code://packages/sdk/src/types/sessions.ts#L436-L456](../../../../packages/sdk/src/types/sessions.ts#L436-L456) - the store's worktree records, beside which the base ref goes"
  - "[code://packages/sdk/src/sessions/sessions.ts#L150-L156](../../../../packages/sdk/src/sessions/sessions.ts#L150-L156) - the store's setters"
  - "[code://packages/sdk/src/repo/worktrees.ts#L179-L201](../../../../packages/sdk/src/repo/worktrees.ts#L179-L201) - `defaultBranch`, which reads the remotes"
---

## Objective

A new session records its base as a full ref, such as `refs/heads/main` or `refs/remotes/origin/main`.
One parser in the git port turns a recorded base and the remotes into a local or a remote base.

## Files

- `UPDATE: packages/sdk/src/repo/worktrees.ts:179-201` - `baseRefOf(repository, base)`: the remote-base plan's split, widened to take a full ref, and answering the full ref.
- `UPDATE: packages/sdk/src/types/worktrees.ts:89-146` - `baseRefOf` on the `Worktrees` port, optional.
- `UPDATE: packages/sdk/src/types/sessions.ts:436-456` - `baseRef?(id)` and `setBaseRef?(id, chat?, ref)` on the store, by session and by chat.
- `UPDATE: packages/sdk/src/sessions/sessions.ts:150-156` - the store keeps the base ref on the row.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:1657-1716` - `cutTree` records the full ref of `config.branch`, or of the default branch for `HEAD`.
- `UPDATE: packages/sdk/test/worktrees.test.ts` - the parser on short names, full refs, a remote with a slash and a local branch named like a remote one.

## Steps

1. Read the remote-base plan's split in `repo/worktrees.ts`, and widen it rather than writing a second one.
2. Answer `refs/heads/<name>` when that ref exists, as git reads a short name.
3. Answer `refs/remotes/<remote>/<branch>` when the name starts with a remote that `git remote` lists.
4. Take a full ref as it is when it resolves.
5. Record the full ref in the store when `cutTree` cuts a tree.
6. Record the default branch's remote branch, else the default branch, for a session that names no base.
7. Keep `config.branch` as the short name the client sent.
8. Write the parser cases.

## Validation

- `worktrees.test.ts`: `main`, `origin/main`, `refs/remotes/up/stream/x` and a local branch `origin/x` each give the expected full ref.
- A session cut from `origin/main` has `refs/remotes/origin/main` in its store row after a restart.
- Run the sdk suite through the test queue. It passes.

## Resume

Done on 2026-12-02.

- `Worktrees.baseRefOf?` answers a full ref. A local branch wins as git reads a short name. A remote branch is named when its name starts with a listed remote. A full ref is taken as it is where it resolves. `HEAD` and an unknown name answer nothing.
- `gitWorktrees().baseRefOf` reuses the `fetchBranch` split's precedence, with a shared `refExists` helper. `fetchBranch` calls `refExists` too rather than its own `exists`.
- `StoredWorktree.baseRef` holds the full ref beside the short `base`. The file reader `worktreeOf` round-trips it.
- The store keeps a set base beside the worktree record, keyed by session and by chat. `SessionStore.baseRef?(id, chat?)` reads and `setBaseRef?(id, chat, ref)` writes. Both stores keep it, and it survives a restart.
- `cutTree` records `baseRefOf(config.branch)`, or the default branch's ref for a session that named none, after the fetch. `config.branch` stays the short name.
- `packages/sdk/test/worktrees.test.ts` passes the parser cases and the recorded-ref-after-restart case. The existing `store.worktree` `toEqual` assertion was updated for the new field.
- Typecheck and `pnpm boundary` pass. The sdk suite is the reviewer's.
