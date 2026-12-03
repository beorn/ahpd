---
title: A client changes a chat's folders
status: todo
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
