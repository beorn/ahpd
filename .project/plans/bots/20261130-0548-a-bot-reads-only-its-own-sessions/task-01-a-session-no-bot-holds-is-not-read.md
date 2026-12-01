---
title: A session no bot holds is not read
status: implemented
depends: []
layer: "plugin"
refs:
  - "[code://packages/bot/src/wake.ts#L272-L280](../../../../packages/bot/src/wake.ts#L272-L280) - `ours` on the `Wake` interface"
  - "[code://packages/bot/src/plugin.ts#L861-L862](../../../../packages/bot/src/plugin.ts#L861-L862) - the check in the `turn_end` ear"
  - "[code://packages/bot/test/bot-post.test.ts#L585-L615](../../../../packages/bot/test/bot-post.test.ts#L585-L615) - the case"
---

## Objective

A question or a turn's end in a session that is no bot's reads nothing of it.

## Files

- `UPDATE: packages/bot/src/wake.ts` - `ours`, and the check at the start of `reach` and `spoke`.
- `UPDATE: packages/bot/src/plugin.ts:844-870` - the check before the `turn_end` ear reads the chat.
- `UPDATE: packages/bot/test/bot-post.test.ts` - the stubs record each session they read, and a case for a session that is no bot's.

## Steps

1. Add `ours(session)` to the wake, which waits for `filled` and reads `started`.
2. Return from `reach` and `spoke` when `ours` is false.
3. Return from the sender-less `turn_end` branch when `ours` is false, before the read.
4. Record the session in the `parentOf` and `front` stubs of `bot-post.test.ts`.
5. Add a case: a question, a post and a turn's end in another session read nothing.
6. Run the case without the fix, and see it fail.
7. Run `packages/bot` through vitest, and run `pnpm typecheck`.

## Validation

- The new case fails without the fix and passes with it.
- The `packages/bot` tests and `pnpm typecheck` pass.

## Resume

- Built on 2026-11-30: `ours` in `wake.ts`, and its checks in `reach`, `spoke` and the `turn_end` ear.
- The new case failed without the fix; 289 cases of `packages/bot` pass with it.
