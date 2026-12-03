---
title: An archive moves the modified time
status: done
depends: []
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/host/chatactions.ts#L47-L87](../../../../packages/sdk/src/host/chatactions.ts#L47-L87) - `sessionFlag`"
  - "[code://packages/sdk/src/host/chatactions.ts#L131-L158](../../../../packages/sdk/src/host/chatactions.ts#L131-L158) - `chatFlag`"
  - "[code://packages/sdk/src/host/catalogue.ts#L651-L663](../../../../packages/sdk/src/host/catalogue.ts#L651-L663) - `modifiedOf`"
  - "[code://packages/sdk/src/types/sessions.ts#L237](../../../../packages/sdk/src/types/sessions.ts#L237) - the kept store's flags"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostStateManager.ts#L136-L143 - `archivedModifiedAt`
---

## Objective

Archiving or restoring a session or a chat sets its `modifiedAt` to now, never earlier than it was, and a restart keeps it.

## Files

- `UPDATE: packages/sdk/src/types/sessions.ts:237` - `archivedAt` and `setArchivedAt`, per session and per chat, optional on the store.
- `UPDATE: packages/sdk/src/host/chatactions.ts:47-87` - `sessionFlag` keeps the time and says the new `modifiedAt`.
- `UPDATE: packages/sdk/src/host/chatactions.ts:131-158` - `chatFlag` does the same for a chat.
- `UPDATE: packages/sdk/src/host/catalogue.ts:651-663` - `modifiedOf` takes the kept time as one more candidate.
- `UPDATE: packages/sdk/src/sessions/sessions.ts` - the file store keeps the two times.
- `UPDATE: packages/sdk/test/` - the archive suite; find it with `rg -ln "isArchivedChanged" packages/sdk/test`.

## Steps

1. Write `archivedModifiedAt(current)`: the later of now and `current`, as VS Code's helper.
2. In `sessionFlag`, when the archive bit moves, keep that time and mark the summary dirty.
3. In `chatFlag`, when the archive bit moves, keep the chat's time and say it on `session/chatUpdated`.
4. Make `modifiedOf` read the kept time, so a session asleep or listed after a restart answers it.
5. Leave the read bit as it is: it moves no time.

## Validation

- Archiving a loaded session moves its `modifiedAt` to now.
- Archiving a sleeping session does the same, and a new host on the same store answers the same time.
- Restoring moves it again; a time in the future is never moved back.
- A chat's archive moves the chat's time and its session's.

## Resume

Built.
`archivedAt` and `setArchivedAt` are on the store, per session and per chat, and the file store keeps both, in `packages/sdk/src/sessions/sessions.ts`.
`archivedModifiedAt` keeps the later of now and the time the row had, in `chatactions.ts`.
`sessionFlag` and `chatFlag` keep the time before they mark the summary dirty, and a chat's archive says its new `modifiedAt` on `session/chatUpdated`.
In `catalogue.ts` the kept time is one more candidate for a live session's `modifiedOf` and for a chat's row and aggregate.
It is also one for a listed row, and for the row a session nothing runs is said with.
The tests are in `packages/sdk/test/host-catalogue.test.ts`, `packages/sdk/test/sessions.test.ts` and `packages/sdk/test/session-sleep.test.ts`.
The typecheck, the boundary check and each of those three test files pass.
