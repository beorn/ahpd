---
title: worktreeFolders all on the first send
status: todo
depends: [task-02-other-folders-get-worktrees.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/sessionconfig.ts#L101-L115](../../../../packages/sdk/src/host/sessionconfig.ts#L101-L115) - the session schema"
  - "[code://packages/sdk/src/host/common.ts#L123-L127](../../../../packages/sdk/src/host/common.ts#L123-L127) - `HOSTS_OWN`"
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
