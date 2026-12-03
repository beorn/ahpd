---
title: Session folder actions widen
status: todo
depends: [task-01-a-client-changes-a-chats-folders.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/chatactions.ts#L1214-L1260](../../../../packages/sdk/src/host/chatactions.ts#L1214-L1260) - the client and session checks"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13508-L13525 - the Agents window's rule
---

## Objective

The session folder actions come from a VS Code Agents window or any client with `session:folders`, for any session with a workspace.
An editor window keeps its multi-root rule.

## Files

- `UPDATE: packages/sdk/src/host/chatactions.ts:1214-1260` - the client check goes; the session check is the editor window's for `vscode-editor-window`, and the Agents window's for every other client.
- `UPDATE: packages/sdk/test/chat-folders.test.ts` - an Agents window and a plain client on a session of two chats and on a worktree session, and an editor window on the same.

## Steps

1. Remove the check that refuses a client that is not `vscode-editor-window`.
2. Keep the editor window's rule: a multi-root record, one chat, no worktree.
3. Take any other client for a session that is not workspace-less.
4. Keep the primary folder pinned in a worktree session.
5. Write the cases.

## Validation

- `chat-folders.test.ts`: an Agents window adds a folder to a session of two chats.
- `chat-folders.test.ts`: an editor window is still refused on that session.
- Run the sdk suite through the test queue. It passes.

## Resume
