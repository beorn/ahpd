---
title: A folder names its repositories
status: todo
depends: [task-01-a-later-folder-has-its-own-git.md]
layer: "sdk host, sdk repo"
refs:
  - "[code://packages/sdk/src/repo/git.ts#L144-L176](../../../../packages/sdk/src/repo/git.ts#L144-L176) - the Git facts of one folder"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L876-L890 - the nested search and its bounds
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSessionRepositoriesMeta.ts#L6-L46 - the shape of `vscode.sessionRepositories`
---

## Objective

A folder that is not a repository is listed in `vscode.nonRepositoryFolders`.
A repository found one level inside it is listed in `vscode.sessionRepositories` with `kind: 'nested'` and its own Git state.

## Files

- `UPDATE: packages/sdk/src/repo/git.ts:144-176` - `nestedRepositories(dir)`: the child folders that are repository roots, one level deep, with VS Code's bounds.
- `UPDATE: packages/sdk/src/host/facts.ts:122-199` - the two keys, and each nested repository's Git state.
- `UPDATE: packages/sdk/test/folder-git-state.test.ts` - a plain folder, a plain folder with two repositories, and a repository folder.

## Steps

1. Copy VS Code's bounds on the nested search: depth one and its count limit.
2. List a folder with no repository in `vscode.nonRepositoryFolders`, by its key.
3. List each nested repository with `kind: 'nested'` and its root, in VS Code's shape.
4. Read and publish each nested repository's Git state under its key.
5. Write the cases.

## Validation

- `folder-git-state.test.ts`: the plain folder with two repositories lists both, each with its branch.
- `folder-git-state.test.ts`: the plain folder with none is in `vscode.nonRepositoryFolders`.
- Run the sdk suite through the test queue. It passes.

## Resume
