---
title: A folder names its repositories
status: done
depends: [task-01-a-later-folder-has-its-own-git.md]
layer: "sdk host, sdk repo"
refs:
  - "[code://packages/sdk/src/repo/git.ts#L144-L176](../../../../packages/sdk/src/repo/git.ts#L144-L176) - the Git facts of one folder"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L1093-L1133 - how the host discovers each folder's repositories, with its conditions
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSessionRepositoriesMeta.ts#L6-L46 - the shape of `vscode.sessionRepositories`
---

## Objective

A folder that is not a repository is listed in `vscode.nonRepositoryFolders`.
A folder that is in a repository is listed in `vscode.sessionRepositories` with its own root.
A repository found one level inside a folder that is not in one is listed with `kind: 'nested'` and its own Git state.

## Files

- `UPDATE: packages/sdk/src/repo/git.ts:144-176` - `nestedRepositories(dir)` and `repositoryRoot(dir)`, one level deep, with VS Code's bounds.
- `UPDATE: packages/sdk/src/host/facts.ts:122-199` - the two keys, and each nested repository's Git state.
- `UPDATE: packages/sdk/test/folder-git-state.test.ts` - a plain folder, a plain folder with two repositories, and a repository folder.

## Steps

1. Copy VS Code's bounds on the nested search: depth one and its count limit.
2. List each folder that is in a repository under its folder key, with its own root as `kind: 'folder'`.
3. List each repository found one level inside a folder that is not in one, with `kind: 'nested'`.
4. List a folder with no repository in `vscode.nonRepositoryFolders`, by its key.
5. Write the key only for a nested repository, a folder below its root, or two folders with roots.
6. Read each nested repository's Git state under the scope of its own root.
7. Write the cases.

## Validation

- `folder-git-state.test.ts`: two repository folders list both as `folder` entries.
- `folder-git-state.test.ts`: a folder inside a repository's root lists that root.
- `folder-git-state.test.ts`: a nested root that is another session folder does not appear.
- `folder-git-state.test.ts`: the plain folder with two repositories lists both, each with its branch.
- `folder-git-state.test.ts`: the plain folder with none is in `vscode.nonRepositoryFolders`.
- `folder-git-state.test.ts`: one repository folder alone writes no key.
- Run the sdk suite through the test queue. It passes.

## Resume
