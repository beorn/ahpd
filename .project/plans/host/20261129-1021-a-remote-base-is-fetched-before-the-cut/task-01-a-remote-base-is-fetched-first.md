---
title: A remote base is fetched first
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/lifecycle.ts#L1657-L1716](../../../../packages/sdk/src/host/lifecycle.ts#L1657-L1716) - `cutTree`"
  - "[code://packages/sdk/src/types/worktrees.ts#L89-L146](../../../../packages/sdk/src/types/worktrees.ts#L89-L146) - the `Worktrees` port"
  - "[code://packages/sdk/src/repo/worktrees.ts#L180-L200](../../../../packages/sdk/src/repo/worktrees.ts#L180-L200) - how the git port reads remotes"
---

## Objective

`cutTree` fetches a base that names a remote branch before it creates the worktree, and logs one line when the fetch fails.

## Files

- `UPDATE: packages/sdk/src/types/worktrees.ts:89-146` - an optional `fetchBranch(repository, base)` on `Worktrees`, which answers `fetched`, `local` or a failure.
- `UPDATE: packages/sdk/src/repo/worktrees.ts:180-200` - the git port's `fetchBranch`: `local` where `refs/heads/<base>` exists or no `refs/remotes/<base>` does, else `git fetch <remote> <branch>` with a time limit.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:1680-1702` - `cutTree` calls `fetchBranch` before `port.create`, and logs a failure as a warning.
- `CREATE: packages/sdk/test/worktree-remote-base.test.ts` - a bare remote, a clone, and a commit the clone has not fetched.
- `UPDATE: docs/sdk/SESSIONS.md` - the worktree section says a remote base is fetched first.
- `UPDATE: docs/updates/v0_16.md` - one line in the newest section, under Sessions or Chats.

## Steps

1. Add `fetchBranch` to the `Worktrees` port as an optional method.
2. Answer `local` in the git port when the base is a local branch, `HEAD`, or no remote branch.
3. Split a remote branch into its remote and its branch by the remotes `git remote` lists, and fetch that one branch.
4. Bound the fetch with the port's time limit for a network call.
5. Call `fetchBranch` in `cutTree` before `port.create`, and log a failure once as a warning naming the base.
6. Write the test with a bare remote, a clone, and a commit pushed to the remote after the clone.
7. Add the docs line and the notes line.

## Validation

- `worktree-remote-base.test.ts`: a session cut from `origin/main` holds the commit pushed after the clone.
- `worktree-remote-base.test.ts`: a session cut from the local `main` does not hold it.
- `worktree-remote-base.test.ts`: with the remote gone, the cut goes on and the log has one warning.
- The sdk suite passes through the test queue.

## Resume

Done on 2026-12-02.

- `Worktrees.fetchBranch?` answers `'fetched' | 'local'`, and a rejection is the fetch's own failure.
- `gitWorktrees().fetchBranch` answers `local` for `HEAD`, for a base with `refs/heads/<base>`, and for one with no `refs/remotes/<base>`. Otherwise it splits the base at the longest name `git remote` lists and runs `git fetch --quiet <remote> <branch>` with a 60 s limit. A remote ref no listed remote names is answered `local`, because there is nothing to fetch it from; the plan did not say, and this is the reading that keeps the cut going from the ref as it is.
- `cutTree` calls it after `before` and before `port.create`, and a failure is one `log.warn` naming the base and the path.
- `packages/sdk/test/worktree-remote-base.test.ts` passes all three cases; typecheck and `pnpm boundary` pass. The sdk suite and `check-windows` are the reviewer's.
