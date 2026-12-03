---
title: A client changes a chat's folders
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/actions.ts#L203-L217](../../../../packages/sdk/src/host/actions.ts#L203-L217) - the refusal"
  - "[code://packages/sdk/src/host/chatactions.ts#L1214-L1293](../../../../packages/sdk/src/host/chatactions.ts#L1214-L1293) - the session actions, whose shape this copies"
  - "[code://packages/sdk/src/types/sessions.ts#L123-L180](../../../../packages/sdk/src/types/sessions.ts#L123-L180) - `StoredChat`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13560-L13616 - the checks
---

## Objective

`chat/workingDirectorySet` and `chat/workingDirectoryRemoved` change one chat's folders with VS Code's checks.
The chat's folders are stored, said by `session/chatUpdated`, and used from the chat's next turn.

## Files

- `UPDATE: packages/sdk/src/host/actions.ts:203-217` - the two actions are no longer refused.
- `UPDATE: packages/sdk/src/host/chatactions.ts:1214-1293` - a case for the two chat actions beside the session ones, with the checks, the locks and the restart.
- `UPDATE: packages/sdk/src/types/sessions.ts:123-180` - `workingDirectories?` on `StoredChat`.
- `UPDATE: packages/sdk/src/sessions/sessions.ts:300-370` - the store writes and reads the chat's folders.
- `CREATE: packages/sdk/test/chat-folders.test.ts` - add, remove, a folder not in the session, the primary, the last folder, an inherited list, and a restart.
- `UPDATE: docs/sdk/CHATS.md` - a chat's own folders.
- `UPDATE: docs/updates/v0_17.md` - one line in the 0.17 notes.

## Steps

1. Remove the two types from the refusal in `actions.ts`.
2. Refuse a folder that is not a folder of the session, in VS Code's words.
3. Refuse removing the chat's primary folder, and removing its last folder.
4. Pin an inherited list as the chat's own before the change applies.
5. Run the check and the change under the chat catalogue lock, then the folder lock.
6. Store the folders on the chat record, and send `session/chatUpdated` with them.
7. Mark the chat's backend to start again in its folders at its next turn.
8. Write the cases, the docs and the notes line.

## Validation

- `chat-folders.test.ts`: an added folder reaches the chat's next start as an extra folder.
- `chat-folders.test.ts`: each refusal names its reason, and nothing changes.
- `chat-folders.test.ts`: after a new host on the same store, the chat has its folders.
- Run the sdk suite through the test queue. It passes.

## Resume

Built on 2026-12-02, uncommitted on `host/20261202-0142-a-chat-adds-and-removes-its-folders`.

- The two actions are served from `chatactions.ts:1317-1406`: a chat channel, a held session, no workspace move in progress, a ready session that holds folders, a provider with `multipleDirectories`, a `file:` URI, an addition that is a folder of the session, and a removal that is neither the primary nor the last. A chat that inherits the session's set has the whole of it pinned into the chat's state before the protocol's reducer runs.
- The new set goes to the chat record (`keepChat` preserves it, `setChatWorkingDirectories` writes or clears it) and into `beside` for the next start. The action goes back to every client of the chat as the client's own, and `session/chatUpdated` tells the session the set. `chatRelaunches` starts the chat again in `next[0]` at its next turn boundary.
- `restart` and `relaunchChat` start each chat in the folders its record holds, the default chat included, so a session folder change does not widen a chat that has pinned its own set.
- No chat catalogue lock or folder lock exists in this host, and the session folder actions are checked and applied synchronously on the event loop, so a check and its change cannot interleave. That is this host's form of task step 5; `chatWorkspaceMoves` refuses a change on a chat a workspace move is between folders for.
- The store reads a chat's `workingDirectories` only when it is a non-empty array of non-empty strings, and restored chat states carry it, so a new host on the same store opens the chat in its subset.
- Cases: `packages/sdk/test/chat-folders.test.ts` (7), `packages/sdk/test/host-files.test.ts` (its refusal case replaced by the applied one), and `packages/sdk/test/ahp-test-cases.test.ts` (the two actions refused through `REFUSALS`, because its seeded session never ran). All three files pass; `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` are clean.
- Docs: `docs/sdk/AHP.md` (both rows and the paragraph on unsupported actions), `docs/sdk/CHATS.md` (a chat's own folders), and `docs/updates/v0_17.md`.
- Review fix, 2026-12-02: the refusals are VS Code's words at `9f04a0193e28` (`agentService.ts`, `_prepareClientChatWorkingDirectoryAction`): "Cannot add <folder> to chat <chat>: it is not a folder of the session." and "Cannot remove the primary folder of chat <chat>." There is no separate last-folder check, since a chat's only folder is its primary, as in VS Code.
