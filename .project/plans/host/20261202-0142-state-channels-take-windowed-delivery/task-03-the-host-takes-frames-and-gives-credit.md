---
title: The host takes frames and gives credit
status: done
depends: [task-01-subscribe-accepts-flow-control.md]
layer: "sdk"
refs:
  - https://github.com/microsoft/agent-host-protocol/blob/spec/v1.1.0/docs/specification/windowed-delivery.md - the receiver's side
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostChannelDelivery.ts - VS Code's reassembly at the last piece
---

## Objective

A client's `channel/frame` pieces on a windowed channel are joined within `hostReceive`, and the host releases them with `channel/credit`.

## Files

- `UPDATE: packages/sdk/src/host/windowed.ts` - reassembly and credit on the receiving side.
- `UPDATE: packages/sdk/src/host/handshake.ts` - route `channel/frame` and `channel/credit` from a client to the window.
- `UPDATE: packages/sdk/test/windowed.test.ts` - reassembly, credit, and a client past its window.

## Steps

1. Route a client's `channel/credit` to the channel's window on the sending side.
2. Keep a client's `channel/frame` pieces per channel, and join them once, at the last piece.
3. Handle the joined message as if it had come whole.
4. Send `channel/credit` for the bytes taken, once the host has handled them.
5. Reset the channel when a client sends past `hostReceive`, with the channel's reset method.

## Validation

- `packages/sdk/test/windowed.test.ts`: three pieces become one message; credit follows; a client past its window is reset.
- `pnpm --filter @ahpd/sdk test`, green.

## Resume

The receiving side is in `packages/sdk/src/host/windowed.ts`. `takeFrame` joins the pieces at the last one, and resets a client past the host's receive window. `creditTaken` answers the bytes taken. `channel/frame` and `channel/credit` are routed in `packages/sdk/src/host.ts`, and the joined message is answered as if it had come whole. Tests in `packages/sdk/test/windowed.test.ts` cover the join, the credit and the reset.

