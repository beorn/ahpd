---
title: A kept commit skips signing and hooks
status: done
depends: []
layer: "sdk repo"
refs:
  - "[code://packages/sdk/src/repo/worktrees.ts#L316-L324](../../../../packages/sdk/src/repo/worktrees.ts#L316-L324) - `commit`"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1917-L1923](../../../../packages/sdk/src/host/lifecycle.ts#L1917-L1923) - the archive commit, one caller"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L622-L633](../../../../packages/sdk/src/host/vscodemethods.ts#L622-L633) - `takeDown`, another caller"
---

## Objective

Every commit that keeps a tree's work runs with `--no-gpg-sign` and `--no-verify`.
When it fails for the person's identity, it runs again as `ahpd <ahpd@localhost>`.

## Files

- `UPDATE: packages/sdk/src/repo/worktrees.ts:316-324` - `commit` adds the two flags and retries once with the host identity in `GIT_AUTHOR_*` and `GIT_COMMITTER_*`.
- `UPDATE: packages/sdk/src/repo/worktrees.ts:47-57` - `git` takes an optional `env` for the retry.
- `UPDATE: packages/sdk/test/worktrees.test.ts` - cases for signing on, a failing hook and no identity.
- `UPDATE: docs/sdk/SESSIONS.md` - the archive sentence says the commit is unsigned and may be by `ahpd`.
- `UPDATE: docs/updates/v0_17.md` - one line in the 0.17 notes.

## Steps

1. Add `--no-gpg-sign` and `--no-verify` to the `git commit` in `commit`.
2. Name the host identity once as a constant: `ahpd` and `ahpd@localhost`.
3. Catch a failed commit and run it again with the identity in the four `GIT_*` variables.
4. Throw the second failure's message, so the callers keep their `could not commit` line.
5. Write a test repository with `commit.gpgsign=true` and a `pre-commit` hook that exits 1.
6. Write a test repository with no `user.name` and no `user.email`, with `HOME` and `GIT_CONFIG_GLOBAL` pointed at empty files.
7. Add the docs sentence and the notes line.

## Validation

- `worktrees.test.ts`: the signed, hooked repository commits, and the hook did not run.
- `worktrees.test.ts`: the repository with no identity commits, and `git log -1 --format=%an <%ae>` prints `ahpd <ahpd@localhost>`.
- `worktrees.test.ts`: a repository with an identity keeps the person's name.
- Run the sdk suite through the test queue. It passes.

## Resume

Done: `commit` runs `--no-gpg-sign --no-verify`, retries once with `HOST_IDENTITY` in the four `GIT_*` variables, and `git` takes an optional `env`. The three cases are in `worktrees.test.ts` under `a kept commit`, and the docs sentence and 0.17 line are in.
