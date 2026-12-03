---
title: A known worktree failure says why
status: done
depends: [task-03-a-missing-git-lfs-leaves-pointer-files.md]
layer: "sdk repo"
refs:
  - "[code://packages/sdk/src/repo/worktrees.ts#L47-L57](../../../../packages/sdk/src/repo/worktrees.ts#L47-L57) - `git` and its error"
  - "[code://packages/sdk/src/repo/worktrees.ts#L204-L224](../../../../packages/sdk/src/repo/worktrees.ts#L204-L224) - `create`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L2441-L2485 - VS Code's three messages
---

## Objective

`git worktree add` runs in the C locale.
A path too long, a missing git-lfs and a left-over lock file each fail with VS Code's plain message instead of git's stderr.

## Files

- `UPDATE: packages/sdk/src/repo/worktrees.ts:204-224` - both `worktree add` runs set `LANG=C` and `LC_ALL=C`, and a failure goes through `worktreeAddFailure(stderr)`.
- `UPDATE: packages/sdk/src/repo/worktrees.ts:47-57` - the error keeps the whole stderr, so the matcher reads every line.
- `CREATE: packages/sdk/test/worktree-add-failures.test.ts` - the matcher on each of the three stderr texts, and on one it does not know.

## Steps

1. Set `LANG=C` and `LC_ALL=C` on the two `worktree add` runs only.
2. Match "file name too long" or "filename too long" in any case.
3. Answer VS Code's long-path message, with the `core.longpaths` sentence on Windows.
4. Answer VS Code's git-lfs message for a git-lfs failure that the retry did not fix.
5. Read the lock file's path from `Unable to create '<path>.lock': File exists`, and name it in VS Code's message.
6. Throw git's own stderr for anything else, as today.
7. Write the matcher cases.

## Validation

- `worktree-add-failures.test.ts`: each known stderr gives its message, and an unknown one gives the stderr.
- Run the sdk suite through the test queue. It passes.

## Resume

Done: both `worktree add` runs set `LANG=C LC_ALL=C`, and a failure goes through the exported `worktreeAddFailure`, which answers the three plain messages and nothing for the rest. The matcher cases are in `worktree-add-failures.test.ts`. The three messages now follow VS Code's words at `9f04a0193e28`.
