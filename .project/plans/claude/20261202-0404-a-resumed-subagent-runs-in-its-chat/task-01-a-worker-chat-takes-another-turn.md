---
title: A worker chat takes another turn
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/types/session.ts#L79-L97](../../../../packages/sdk/src/types/session.ts#L79-L97) - `SubagentChat`, which gains `next`"
  - "[code://packages/sdk/src/host/spawn.ts#L781-L898](../../../../packages/sdk/src/host/spawn.ts#L781-L898) - `openSubagent`, where the first turn opens and `end` closes it"
  - "[code://packages/sdk/src/host/lifecycle.ts#L446-L453](../../../../packages/sdk/src/host/lifecycle.ts#L446-L453) - where a session's worker chats and their `endedWorkers` entries go"
  - "[code://packages/sdk/src/sessions/nested.ts#L970-L980](../../../../packages/sdk/src/sessions/nested.ts#L970-L980) - the nested proxy, which maps an inner worker chat to an outer one"
---

## Objective

A backend can open a new turn on a worker chat whose turn has ended.
The new turn has its own id and its own `end`, and the chat reads as running until that turn ends.

## Files

- `UPDATE: packages/sdk/src/types/session.ts:79-97` - add `next(prompt: string): SubagentChat` to `SubagentChat`, with its doc.
- `UPDATE: packages/sdk/src/host/spawn.ts:781-898` - build the handle in one function that `openSubagent` and `next` both use.
- `UPDATE: packages/sdk/test/subagent-chat.test.ts` - the cases in *Validation*.

## Steps

1. Read `subagent-chat.test.ts` and `subagent-link.test.ts`, which cover `openSubagent` today.
2. Add `next(prompt)` to `SubagentChat` in `types/session.ts`, and say it opens a turn after the last one ended.
3. Move the handle that `openSubagent` returns into a function of the chat URI and the turn.
4. In `next`, give the worker's record a new `turnId` and `openedAt`, and remove the URI from `endedWorkers`.
5. Send `chat/turnStarted` on the worker chat with the new turn id and `prompt`, with origin `tool`.
6. Make `next` on a chat whose turn is still open return the open turn's handle and start nothing.
7. Check that a worker chat restored after a restart is in `subagents`, so `next` finds it.
8. Check that the nested proxy needs no change, because an inner host sends its own `chat/turnStarted`.
9. Write the cases in *Validation*.

## Validation

- Open a worker chat, end its turn and call `next("more")`.
- Expect a second turn with message "more", and the chat running.
- A case ends the second turn and reads both turns complete, and the chat unread.
- A case calls `next` while the first turn is open and reads one turn.
- `pnpm test packages/sdk` passes.

## Resume

Done on 2026-12-02.
`next` is optional on `SubagentChat`, so the test fakes that build one stay valid.
The nested proxy needed a change: it ignored every action after a worker's first turn ended, so it now opens the outer chat's next turn.
A worker chat restored after a restart is not in `subagents`, so it takes no new turn; see [deferred.md](deferred.md).
