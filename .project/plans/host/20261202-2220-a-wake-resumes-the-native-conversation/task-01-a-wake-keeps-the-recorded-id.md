---
title: A wake keeps the recorded native id
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L2211-L2214](../../../../packages/sdk/src/host/spawn.ts#L2211-L2214) - the `keepChat` call that writes `chatId ?? idOf(uri)`"
  - "[code://packages/sdk/src/host/chatrecord.ts#L184](../../../../packages/sdk/src/host/chatrecord.ts#L184) - the fallback `backendId ?? was?.backendId ?? chatIdFor(uri, chatUri) ?? id`"
  - "[code://packages/sdk/test/session-sleep.test.ts#L93-L120](../../../../packages/sdk/test/session-sleep.test.ts#L93-L120) - `wrapped`, a fake agent this test can give its own `agentId()`"
---

## Objective

Spawn never writes the host session id over a native id the chat's row already holds.
A new row still gets the host session id, through the fallback in `keepChat`.

## Files

- `UPDATE: packages/sdk/src/host/spawn.ts:2211-2214` - pass `chatId` to `ctx.keepChat` instead of `chatId ?? idOf(uri)`, and correct the comment over the call.
- `UPDATE: packages/sdk/test/session-wake.test.ts` - add the cases in *Validation*.

## Steps

1. Change the `keepChat` call at the end of `spawn` to pass `chatId` as it is.
2. Rewrite the comment over that call: a row keeps its id, and a new row gets the session id.
3. Add a test agent whose `agentId()` answers a fixed native id that differs from the host session id.
4. Write a test that completes one turn, then wakes the session twice with no turn between.
5. Make the test read the row after each wake.
6. Run the test against the old line and confirm that it fails.

## Validation

- `packages/sdk/test/session-wake.test.ts`: after two wakes with no turn between, the row holds the native id. The second wake resumes it.
- `packages/sdk/test/session-wake.test.ts`: a new session's default chat row holds the host session id before its first turn.
- `pnpm test packages/sdk/test` passes.

## Resume

`spawn` passes `chatId` to `keepChat` as it is.
The fallback in `keepChat` needed one correction the plan did not know: for an opaque default chat, `chatIdFor` answers the minted chat UUID rather than nothing, so a new row would have held that instead of the host session id.
The fallback now skips `chatIdFor` for a row marked default, which is the chat that is the session.
The test's fake backend keeps its transcript under the native id, as a real backend does, so a wake can read it back.
`node tools/test-run.mjs packages/sdk/test/session-wake.test.ts` passes, and the native-id case fails against `chatId ?? idOf(uri)`.
