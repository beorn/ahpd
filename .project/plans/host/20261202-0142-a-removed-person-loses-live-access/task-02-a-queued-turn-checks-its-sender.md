---
title: A queued turn checks its sender
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/queuedrain.ts#L33-L36](../../../../packages/sdk/src/host/queuedrain.ts#L33-L36) - `Sender`"
  - "[code://packages/sdk/src/host/queuedrain.ts#L203-L245](../../../../packages/sdk/src/host/queuedrain.ts#L203-L245) - `ended` and the start"
  - "[code://packages/sdk/src/host/lifecycle.ts#L2333-L2356](../../../../packages/sdk/src/host/lifecycle.ts#L2333-L2356) - `beginOrRun`"
  - "[code://packages/sdk/src/host/owners.ts#L81-L90](../../../../packages/sdk/src/host/owners.ts#L81-L90) - an owner's principal"
---

## Objective

A queued message starts only while the principal that queued it stands.
Otherwise its turn ends `rejected` with `errorType` `principal-removed`, and the drain takes the next message.

## Files

- `UPDATE: packages/sdk/src/host/queuedrain.ts:33-36` - `Sender` keeps a principal.
- `UPDATE: packages/sdk/src/host/queuedrain.ts:203-245` - a refusal for standing ends the turn as `rejected` with `principal-removed`.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:2333-2356` - `beginOrRun` reads the principal's standing at its start and before the backend gets the turn.
- `CREATE: packages/sdk/test/queued-standing.test.ts` - the cases in *Validation*.

## Steps

1. Keep the connection's principal in `Sender` when a client queues a message.
2. Keep the owner's principal from `owners.ts` when the host queues a message for an owner.
3. Hand the principal to `beginOrRun` with the sender.
4. Refuse the turn in `beginOrRun` when the principal answers `standing()` false.
5. Read standing again after any relaunch, before the backend gets the message.
6. End such a turn through `ended('rejected', 'principal-removed', ...)` and drain the next message.

## Validation

- `queued-standing.test.ts`: a message queued before its sender's removal ends `rejected` with `principal-removed`.
- The message behind it starts.
- A message the host queued for an owner with no kept principal starts as today.
- `node tools/test-run.mjs packages/sdk/test/queued-standing.test.ts` passes.

## Resume

Done 2026-12-02.
`node tools/test-run.mjs packages/sdk/test/queued-standing.test.ts` passes.
The type check and `pnpm boundary` pass.
