---
title: An archive stops a chat that never spoke
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/sleep.ts#L181-L192](../../../../packages/sdk/src/host/sleep.ts#L181-L192) - `quiet`"
---

## Objective

An archive stops the agent of a session whose chat never took a turn, and asks again when it is offered again.

## Files

- `UPDATE: packages/sdk/src/host/sleep.ts:181-208` - `sleep` takes a reason; an archive's sleep skips the no-turn rule.
- `UPDATE: packages/sdk/src/host/chatactions.ts:55-78` - a repeated archive asks for the sleep, and a refusal is logged.
- `UPDATE: packages/sdk/test/session-sleep.test.ts` - an archived session that never spoke.

## Steps

1. Give `sleep` a reason, `idle` or `archive`.
2. Skip the no-turn rule of `quiet` for `archive`.
3. Ask for the sleep on an archive offer even when the flag did not move.
4. Keep the early return for the dispatch only.
5. Log a refused sleep with its reason.
6. Write the tests.

## Validation

- The sleep test: an archived session that never spoke has its agent stopped.
- An idle session that never spoke is still not evicted.
- The sdk suite passes.

## Resume

Built and validated.
`sleep` takes a reason, and `awake` says why a session may not sleep for it.
An archive asks `sleep` with `archive`, which skips the no-turn rule, on the first archive and on every archive offered again.
A refused sleep is logged with its reason, and a failed one is logged by the archive.
The residency also lets an archived session go by the `archive` rule.
