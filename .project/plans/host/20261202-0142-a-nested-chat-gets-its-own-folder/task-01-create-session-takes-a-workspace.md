---
title: create_session takes a workspace
status: done
depends: []
layer: "sdk tools, sdk host"
refs:
  - "[code://packages/sdk/src/tools/session.ts#L975-L990](../../../../packages/sdk/src/tools/session.ts#L975-L990) - the `currentSession` branch"
  - "[code://packages/sdk/src/types/host.ts#L1946-L1955](../../../../packages/sdk/src/types/host.ts#L1946-L1955) - `createChat`"
  - "[code://packages/sdk/src/host/chatworkspace.ts#L13-L87](../../../../packages/sdk/src/host/chatworkspace.ts#L13-L87) - the chat workspace shapes and their checks"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionServerTools.ts#L918-L933 - VS Code's checks
---

## Objective

`create_session` with `currentSession` and a `workspace` makes a chat in that folder, where the agent has `multipleDirectories`.

## Files

- `UPDATE: packages/sdk/src/tools/session.ts:975-990` - take `workspace` with `currentSession`; keep refusing `worktree`.
- `UPDATE: packages/sdk/src/types/host.ts:1946-1955` - `workspace?: ChatWorkspace` on the tools' `createChat`.
- `UPDATE: packages/sdk/src/host/tooling.ts:2066-2100` - `openChat` passes the workspace to the chat workspace path.
- `UPDATE: packages/sdk/test/sessiontools.test.ts` - a folder, a scratch folder, a relative path, a query, an agent without `multipleDirectories`, and a quick chat.
- `UPDATE: docs/sdk/TOOLS.md` - the `workspace` input with `currentSession`.

## Steps

1. Refuse `workspace` with `currentSession` when the agent has no `multipleDirectories`, in VS Code's words.
2. Refuse a value that is not a plain absolute `file:` URI, or has a query or a fragment.
3. Refuse a chat's scratch folder, as `createChat` with `vscode.chatWorkspace` refuses it.
4. Pass `{ kind: 'folder', uri }` to `createChat`, which adds the folder to the session for that chat.
5. Keep the trust question for a folder the session did not have.
6. Write the cases and the docs.

## Validation

- `sessiontools.test.ts`: the new chat works in the folder, and the session's folders list it.
- `sessiontools.test.ts`: each refusal names its reason, and the session keeps its chats.
- Run the sdk suite through the test queue. It passes.

## Resume
