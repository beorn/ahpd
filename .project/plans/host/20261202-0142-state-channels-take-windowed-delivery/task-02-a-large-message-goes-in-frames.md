---
title: A large message goes in frames
status: done
depends: [task-01-subscribe-accepts-flow-control.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/rpc.ts#L199-L230](../../../../packages/sdk/src/rpc.ts#L199-L230) - `behind` and `send`"
  - "[code://packages/sdk/src/host.ts#L1357](../../../../packages/sdk/src/host.ts#L1357) - an action sent to a connection"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L845](../../../../packages/sdk/src/host/sessionmethods.ts#L845) - an envelope sent to one subscriber"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostChannelDelivery.ts - VS Code's scheduler
---

## Objective

A message for a windowed channel goes whole when the credit allows it.
A message larger than a frame goes in `channel/frame` pieces, and waits while the credit is spent.

## Files

- `UPDATE: packages/sdk/src/host/windowed.ts` - the scheduler: credit, frames, and the queue per channel.
- `UPDATE: packages/sdk/src/host.ts:1357` - send a windowed channel's action through its window.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:845` - the same for the snapshot and the envelopes after it.
- `UPDATE: packages/sdk/src/rpc.ts:199-230` - leave a windowed channel's held bytes out of `behind`.
- `UPDATE: packages/sdk/test/windowed.test.ts` - frames, credit and the ordinary path.

## Steps

1. Port the parts of VS Code's scheduler that size a frame to the credit left and the frame limit.
2. Send a message whole when it fits the credit and the frame limit.
3. Split a larger message into `channel/frame` pieces, and send each piece as the credit allows.
4. Hold the channel's later messages behind a message in pieces, in order.
5. Release waiting pieces when a `channel/credit` arrives for the channel.
6. Count only a non-windowed channel's bytes in `behind`, so #508 and #550 still hold for it.
7. Check that the capture still redacts each frame's data.

## Validation

- Test in `packages/sdk/test/windowed.test.ts` that a snapshot of three frames waits for credit, then goes in order.
- Test in the same file that one windowed and one ordinary channel keep their orders.
- Test in the same file that only the ordinary channel counts in `behind`.
- `pnpm --filter @ahpd/sdk test` and `pnpm --filter @ahpd/server test`, green.

## Resume

The scheduler is in `packages/sdk/src/host/windowed.ts`. `deliver` splits a message larger than a frame and holds the rest to the credit. `credit` releases what waits. `broadcast`, `refuse` and the subscribe replay send a windowed channel's messages through its window. `Peer.unbounded` writes them without the queue bound, and `behind` leaves the windowed frames out. Tests in `packages/sdk/test/windowed.test.ts` cover frames, credit, order and the bound. The review fix holds a windowed subscribe's or reconnect's window back until its result is written, so the snapshot and any replayed or live action after it follow the result in order.

