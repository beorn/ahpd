---
title: A forced removal keeps the work
status: done
depends: [task-01-a-kept-commit-skips-signing-and-hooks.md]
layer: "sdk repo"
refs:
  - "[code://packages/sdk/src/repo/worktrees.ts#L279-L305](../../../../packages/sdk/src/repo/worktrees.ts#L279-L305) - `remove` and its `force`"
  - "[code://packages/sdk/src/sessions/checkpoints.ts#L80-L100](../../../../packages/sdk/src/sessions/checkpoints.ts#L80-L100) - how ahpd already writes a tree with `commit-tree` and `update-ref`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L645-L680 - VS Code's preserve step
---

## Objective

Before `git worktree remove --force`, the git port commits a dirty tree to `refs/vscode-preserved-worktrees/<uuid>`.
The branch and the index stay as they are, and the log says how to recover the commit.

## Files

- `UPDATE: packages/sdk/src/repo/worktrees.ts:279-305` - `remove` with `force` preserves the tree first, when the tree is registered and its `.git` file is there.
- `UPDATE: packages/sdk/test/worktree-removals.test.ts` - a forced removal of a dirty tree, of a clean tree, and of a tree with no identity.
- `UPDATE: docs/sdk/SESSIONS.md` - the forced removal sentence names the ref and the recover command.

## Steps

1. Capture the tree's working files as a tree object with a temporary index, as `checkpoints.ts` does.
2. Skip the commit when that tree equals `HEAD^{tree}`.
3. Run `commit-tree` with `HEAD` as the parent and the message `Preserving worktree before removal: <path>`.
4. Retry `commit-tree` with the host identity from task 01 when the first run fails.
5. Write the commit to `refs/vscode-preserved-worktrees/<uuid>` with `update-ref` in the main repository.
6. Log one warning: the ref and `git branch recovered-worktree <ref>`.
7. Throw before the removal when any step fails, so a forced removal never loses work silently.
8. Add the cases and the docs sentence.

## Validation

- `worktree-removals.test.ts`: a dirty tree removed with `force` leaves one ref whose tree holds the dirty file.
- `worktree-removals.test.ts`: a clean tree leaves no ref.
- `worktree-removals.test.ts`: the session's branch points where it pointed before the removal.
- Run the sdk suite through the test queue. It passes.

## Resume

Done: `remove` runs `preserveBeforeRemoval` before a forced removal, which writes the tree to `refs/vscode-preserved-worktrees/<uuid>` with `commit-tree` + `update-ref` and retries with the host identity. The cases are in `worktree-removals.test.ts` under `a forced removal keeps the work`, and the docs sentence is in. The missing-`.git` refusal and its message now follow VS Code at `9f04a0193e28`.
