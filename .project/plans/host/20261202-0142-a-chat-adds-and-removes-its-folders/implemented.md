---
title: A chat adds and removes its folders - implemented
date: 2026-12-02
refs:
  - git://cca51c15b077401e3b9ac481f8f7e5a4ae0da164
  - "[code://packages/sdk/src/host/chatactions.ts](../../../../packages/sdk/src/host/chatactions.ts)"
  - "[code://packages/sdk/src/host/chatrecord.ts](../../../../packages/sdk/src/host/chatrecord.ts)"
---

A client can now change one chat's own folders with `chat/workingDirectorySet` and `chat/workingDirectoryRemoved`.
Both were refused as unsupported before.

## What was built

- [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts) - the two actions keep a chat's folders a subset of the session's.
- The first change pins the set the chat inherited, so the chat stops following the session's later changes.
- [`code://packages/sdk/src/host/chatrecord.ts`](../../../../packages/sdk/src/host/chatrecord.ts) - the set is kept on the chat's record and said as `session/chatUpdated`.
- The chat starts again in its folders, resumed, at its next turn.
- A folder the session does not have is refused, and so is the chat's primary folder, in VS Code's words.
- [`code://packages/sdk/src/host/actions.ts`](../../../../packages/sdk/src/host/actions.ts) - `session/workingDirectorySet` from a client that is not an editor window follows the Agents window's rule.
- That rule allows any session with a workspace, and a worktree's primary folder stays pinned.
- `AHP.md` and `CHATS.md` document the actions.

## Verified

- `chat-folders.test.ts`, `ahp-test-cases.test.ts` and `host-files.test.ts` cover the actions.
- Typecheck, boundary, and the sdk, server and computer suites pass locally.

## Departures from the plan

- The review made the refusal texts match VS Code's Agents window at `9f04a0193e28`.
- The check that kept a chat's last folder is gone, as VS Code has none.
