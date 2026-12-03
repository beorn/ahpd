---
title: The native id is kept as soon as the backend names it
status: done
depends: [task-01-a-wake-keeps-the-recorded-id.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L1869-L1883](../../../../packages/sdk/src/host/spawn.ts#L1869-L1883) - the turn-end check that writes `agentId()` to the row, today on `chat/turnComplete` and `chat/turnCancelled` only"
  - "[code://packages/sdk/src/host/spawn.ts#L2102-L2105](../../../../packages/sdk/src/host/spawn.ts#L2102-L2105) - `onHandshake`, which sets `reported` and the models today"
  - "[code://packages/agent-acp/src/session/opening.ts#L876-L898](../../../../packages/agent-acp/src/session/opening.ts#L876-L898) - ACP sets `acpSessionId`, then calls `onHandshake`"
---

## Objective

The chat's row holds the backend's `agentId()` from the moment the backend names it.
A first turn that fails, or a daemon that stops during it, leaves the native id in the row.

## Files

- `UPDATE: packages/sdk/src/host/spawn.ts:1869-1883` - move the check into one function, and call it on `chat/error` as well.
- `UPDATE: packages/sdk/src/host/spawn.ts:2102-2105` - call the same function from `onHandshake`.
- `UPDATE: packages/sdk/test/session-wake.test.ts` - add the cases in *Validation*.

## Steps

1. Move the turn-end check into one function in `spawn`, with its provider and folder lines.
2. Give the function the session URI and the chat URI as its arguments.
3. Make the function do nothing when `byChat` holds no chat for the chat URI or `agentId()` answers nothing.
4. Call the function on `chat/turnComplete`, `chat/turnCancelled` and `chat/error`.
5. Call the function from `onHandshake`, after the lines it runs today.
6. Write the tests in *Validation* with the fake agent of task 01.

## Validation

- `packages/sdk/test/session-wake.test.ts`: the agent names its id, then its first turn ends in `chat/error`. The row holds that id, and a wake resumes it.
- `packages/sdk/test/session-wake.test.ts`: a handshake during a first turn writes the id before the turn ends.
- `packages/sdk/test/session-wake.test.ts`: a handshake inside `create`, before the host holds the chat, writes nothing and throws nothing.
- `pnpm test packages/sdk/test` passes.

## Resume

The turn-end check is now `keepNamedId(sessionUri, chat)`, defined in `spawn` beside the `foreign` it reads.
It is called on `chat/turnComplete`, `chat/turnCancelled` and `chat/error`, and from `onHandshake` after `setAgentModels`.
A handshake inside `create` runs it before `byChat` holds the chat, so it writes nothing; the turn end writes the id.
The record's provider and folder lines are unchanged, and are still skipped for a chat of another backend.

The fake agent needed one addition the task did not name.
Echo only remembers a conversation when a turn completes, so after a failed first turn a wake found no catalogue row for the native id, while a real ACP server answers a load for a conversation it started.
The fake now answers `find` for its native id from the moment it starts the conversation, which is what the host asks first, so the failed-turn wake resumes it.
The test file passes 23/23, and `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` are clean.
