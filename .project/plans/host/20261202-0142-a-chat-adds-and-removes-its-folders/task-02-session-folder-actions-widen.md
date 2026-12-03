---
title: Session folder actions widen
status: done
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

Built on 2026-12-02, uncommitted on `host/20261202-0142-a-chat-adds-and-removes-its-folders`.

- The editor-window refusal is gone. `editorWindow` is read once: that client keeps VS Code's rule (a multi-root record, not workspace-less, no worktree, and one chat which is the default), and every other client is refused only for a workspace-less session.
- A worktree session's primary folder was already pinned for every client; the case that proves it now runs from a plain client, and an editor window is refused on the worktree altogether.
- `chat-folders.test.ts` gained four cases: an Agents window and a plain client on a session of two chats, an editor window refused on that session, and a worktree session where an editor window is refused while an Agents window adds a folder and a plain client removes it with the primary pinned. The worktree case runs the echo backend with `multipleDirectories` against a real repository.
- `host-files.test.ts` moved with the rule: its plain client is now accepted on a session with a workspace, and the session's folders say the addition.
- `ahp-test-cases.test.ts` moved: with a plain client the session folder actions now reach the readiness and primary checks, so the editor-window rule in `REFUSALS` is replaced by "Session is not ready for working-directory changes: <uri>" and "The primary working directory cannot be removed." The other session folder cases now apply as the protocol expects.
- `docs/sdk/AHP.md`'s `session/workingDirectorySet` row states both rules; the rest of the session rows already read "on the conditions a set is".
- `chat-folders.test.ts` (11), `host-files.test.ts` (60 passed, 1 skipped) and `ahp-test-cases.test.ts` (771) pass. `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` are clean.
