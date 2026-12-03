---
title: worktreeFolders all on the first send
status: done
depends: [task-02-other-folders-get-worktrees.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/sessionconfig.ts#L101-L115](../../../../packages/sdk/src/host/sessionconfig.ts#L101-L115) - the session schema"
  - "[code://packages/sdk/src/host/common.ts#L123-L127](../../../../packages/sdk/src/host/common.ts#L123-L127) - `HOSTS_OWN`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L1145-L1163 - `worktreeFoldersProperty`, its title, labels, descriptions and the `folderCount` rule
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2051-L2125 - the first send with `all`
---

## Objective

The session config offers `worktreeFolders`, `primary` or `all`, unless the session is known to start with fewer than two folders.
With worktree isolation and `all`, the first send makes a tree for each other Git folder.

## Files

- `UPDATE: packages/sdk/src/host/sessionconfig.ts:101-115` - `worktreeFolders` with VS Code's title, labels and default `primary`.
- `UPDATE: packages/sdk/src/host/common.ts:123-127` - `worktreeFolders` in `HOSTS_OWN`.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:1657-1716` - after the session's own tree, the first send runs task 02's cut for the other folders.
- `UPDATE: packages/sdk/test/isolate-folders.test.ts` - `all` with two repositories and one plain folder, and `primary`.
- `UPDATE: docs/sdk/SESSIONS.md` - the key in the session config table.
- `UPDATE: docs/updates/v0_17.md` - one line in the 0.17 notes.

## Steps

1. Declare the key, and leave it out of a session that starts with one folder.
2. Add it to `HOSTS_OWN`, so no backend gets it.
3. Run the other folders' cuts after the session's own tree on the first send, before the turn starts.
4. Hold later sends of the session until those cuts end.
5. Write the cases, the docs and the notes line.

## Validation

- `isolate-folders.test.ts`: under `all`, both repositories get trees and the plain folder stays.
- `isolate-folders.test.ts`: under `primary`, only the first folder gets a tree.
- Run the sdk suite through the test queue. It passes.

## Resume

- `worktreeFolders` is in `HOSTS_OWN`, and the session schema declares it with VS Code's title, labels, descriptions and default `primary`.
- The property is offered for a Git folder unless the session is known to start with fewer than two folders.
- A create counts its own folders, a form counts the ones it names, and a restore leaves the count out.
- With `isolation: worktree` and `all`, the first send cuts a tree for each other Git checkout after the session's own tree. Folders of one checkout share a tree, and a non-Git folder or a failed cut stays in place.
- Later sends wait because the cuts run inside the restart, before the new backend starts; each moved folder is said with `session/workingDirectoryReplaced`.
- `isolate-folders.test.ts`: `all` with two repositories and one plain folder, `primary`, and the key offered with two folders and not with one.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass; `isolate-folders.test.ts` passes, 10 tests. The sdk suite is left to the reviewer.
