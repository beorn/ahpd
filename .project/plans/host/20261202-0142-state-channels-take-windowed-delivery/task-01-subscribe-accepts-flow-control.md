---
title: Subscribe accepts flow control
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/sessionmethods.ts#L757-L780](../../../../packages/sdk/src/host/sessionmethods.ts#L757-L780) - `subscribe`"
  - "[code://packages/sdk/src/host/handshake.ts#L713](../../../../packages/sdk/src/host/handshake.ts#L713) - `reconnect`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostProtocolTransition.ts#L16-L26 - the two frame limit names
---

## Objective

A `subscribe` or a `reconnect` that offers `flowControl.receive` on a non-root state channel is answered with the accepted `clientReceive` and `hostReceive`.

## Files

- `CREATE: packages/sdk/src/host/windowed.ts` - the limits, the negotiation, and one window per subscribed channel.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:757-780` - read the offer and answer the accepted values.
- `UPDATE: packages/sdk/src/host/handshake.ts:713` - the same for each subscription a `reconnect` carries.
- `UPDATE: packages/sdk/src/host/limits.ts` - the host's window and frame limits, 1 MiB and 16 MiB.
- `CREATE: packages/sdk/test/windowed.test.ts` - the negotiation cases.

## Steps

1. Read `windowBytes`, and `maxFrameBytes` or `maximumFrameBytes`, from `flowControl.receive`.
2. Refuse an offer whose values are not positive integers, with `InvalidParams`.
3. Accept for `clientReceive` the lower of each offered value and the host's limit.
4. Answer `hostReceive` with the host's own receive limits, no higher than the offer.
5. Answer both frame limit names in each accepted object.
6. Accept nothing on the root channel, and answer no `flowControl` there.
7. Keep a window for each accepted channel on the connection, and drop it at unsubscribe and at close.

## Validation

- Test in `packages/sdk/test/windowed.test.ts` an offer above the limits, one below, and one with only the old name.
- Test in the same file a bad offer and an offer on the root.
- `pnpm --filter @ahpd/sdk test`, green.

## Resume

Negotiation built in `packages/sdk/src/host/windowed.ts` (`acceptFlowControl`), the limits in `packages/sdk/src/host/limits.ts`, and a window kept per connection and per channel, dropped at unsubscribe and at close. `subscribe` and `reconnect` read the offer, answer both frame names, and refuse a non-positive offer. The negotiation cases are in `packages/sdk/test/windowed.test.ts`. The review fix holds each new window until its command's result is written, so `channel/snapshot` never precedes the `subscribe` or `reconnect` result.

