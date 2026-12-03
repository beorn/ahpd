---
title: The summary lists chat worktrees
status: done
depends: [task-02-other-folders-get-worktrees.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/facts.ts#L470-L500](../../../../packages/sdk/src/host/facts.ts#L470-L500) - the summary's `_meta`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L2203-L2227 - the key and its rules
---

## Objective

The session summary lists in `_meta['vscode.isolatedChatWorktrees']` the trees made for chats that moved alone, as `file` URIs.

## Files

- `UPDATE: packages/sdk/src/host/facts.ts:470-500` - the key, from the session's trees that a chat's move made.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:1320-1375` - a tree made by a chat's move is marked as that chat's.
- `UPDATE: packages/sdk/test/isolate-folders.test.ts` - the list after a move, after the chat moves to another session, and after a removal.

## Steps

1. Mark a tree in `additionalWorktrees` with the chat whose move made it.
2. List each marked tree while it belongs to the session's project.
3. Move a tree's mark with its chat to another session.
4. Write the cases.

## Validation

- `isolate-folders.test.ts`: the list holds the chat's tree as a `file` URI, and not the session's own tree.
- Run the sdk suite through the test queue. It passes.

## Resume

- `StoredWorktree` has an optional `chat`, the chat whose move made the tree.
- `moveChatWorkspace` records the chat's own new tree and each other checkout's tree with that chat.
- The session summary writes `_meta['vscode.isolatedChatWorktrees']`, each marked tree as a `file` URI, and no session tree.
- `movedTo` takes a moved chat's trees out of the session it left and puts them in the one it joined, once.
- `isolate-folders.test.ts`: the list after a move (and not the session's own tree), after the chat moves to another session, and the trees removed with the session.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass; `isolate-folders.test.ts` passes.
