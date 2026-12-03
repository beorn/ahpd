---
title: A missing git-lfs leaves pointer files
status: done
depends: []
layer: "sdk repo, sdk host"
refs:
  - "[code://packages/sdk/src/repo/worktrees.ts#L204-L224](../../../../packages/sdk/src/repo/worktrees.ts#L204-L224) - `create`"
  - "[code://packages/sdk/src/types/worktrees.ts#L89-L146](../../../../packages/sdk/src/types/worktrees.ts#L89-L146) - `create`'s answer on the port"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1657-L1716](../../../../packages/sdk/src/host/lifecycle.ts#L1657-L1716) - `cutTree`, which reads the answer"
  - "[code://packages/sdk/src/host/tooling.ts#L3152-L3161](../../../../packages/sdk/src/host/tooling.ts#L3152-L3161) - `turnInstructions`"
  - "[code://packages/sdk/src/sessions/steer.ts#L11-L18](../../../../packages/sdk/src/sessions/steer.ts#L11-L18) - a `systemNotification` part"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L452-L493 - the retry
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L334-L349 - the notice
---

## Objective

When `git worktree add` fails because git-lfs cannot run, the port runs it again with the LFS filter off.
The session starts with pointer files, its chat shows VS Code's notice, and the agent is told the files are pointers.

## Files

- `UPDATE: packages/sdk/src/repo/worktrees.ts:204-224` - `create` retries a git-lfs failure with `-B` and the three `filter.lfs` settings, refreshes the index, and answers `{ gitLfsPointerFiles: true }`.
- `UPDATE: packages/sdk/src/types/worktrees.ts:89-146` - `create` may answer `{ gitLfsPointerFiles?: boolean }`; a port that answers nothing is read as `false`.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:1657-1716` - `cutTree` returns the flag with the tree.
- `UPDATE: packages/sdk/src/host/tooling.ts:3152-3161` - a session whose tree has pointer files gets one pointer-file instruction on its next turn.
- `CREATE: packages/sdk/test/worktree-git-lfs.test.ts` - a repository with an LFS file and a `PATH` with no `git-lfs`.
- `UPDATE: docs/sdk/SESSIONS.md` - the worktree section says what happens without git-lfs.

## Steps

1. Match a git-lfs failure on any stderr line with VS Code's `isGitLfsMissing` pattern.
2. Return at once when the worktree path exists, because only the post-checkout hook failed.
3. Run again with `-c filter.lfs.process= -c filter.lfs.smudge= -c filter.lfs.required=false` and `-B` in place of `-b`.
4. Run `git update-index --refresh` in the tree, retrying a held `index.lock` five times, 200 ms apart.
5. Answer `{ gitLfsPointerFiles: true }` from `create`, and carry it out of `cutTree`.
6. Add one `systemNotification` part with VS Code's text and `_meta` kind `worktreeGitLfsUnavailable`, severity Warning, to the starting turn.
7. Add the pointer-file instruction to `turnInstructions` for that session's next turn.
8. Write the test with a fake `.gitattributes` LFS filter whose command is missing.

## Validation

- `worktree-git-lfs.test.ts`: the session starts, the LFS file is a pointer file, and `git status` in the tree is clean.
- `worktree-git-lfs.test.ts`: the first turn holds the notice part, and the turn's instructions hold the pointer-file line.
- `worktree-git-lfs.test.ts`: a failure that is not about git-lfs still ends the start.
- Run the sdk suite through the test queue, and `check-windows` on the PR. Both pass.

## Resume

Done: `create` retries a git-lfs failure and answers `{ gitLfsPointerFiles: true }`. The flag reaches `sendTurn`, which says the notice, and `turnInstructions`, which tells the agent next turn. Tests in `worktree-git-lfs.test.ts`. The git-lfs match, notice text, index refresh and retry now follow VS Code at `9f04a0193e28`.
