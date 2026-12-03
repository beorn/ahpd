---
title: State channels take windowed delivery - implemented
date: 2026-12-02
refs:
  - "[code://packages/sdk/src/host/windowed.ts](../../../../packages/sdk/src/host/windowed.ts)"
  - "[code://packages/sdk/test/windowed.test.ts](../../../../packages/sdk/test/windowed.test.ts)"
  - https://github.com/ahpio/ahpd/pull/575 - the merge, `2d694688e`
---

The host accepts the `flowControl` a client offers on every state channel but the root, and sends a large message there in `channel/frame` pieces, held to the credit the client releases.

## What was built

- [`code://packages/sdk/src/host/windowed.ts`](../../../../packages/sdk/src/host/windowed.ts) - `acceptFlowControl`, the negotiation on `subscribe` and `reconnect`, with both frame-size names answered and a non-positive offer refused; a window per connection and channel, dropped at unsubscribe and close; `deliver`, which splits a message larger than a frame and holds the rest to the credit; `credit`; and the receiving side, `takeFrame` and `creditTaken`.
- [`code://packages/sdk/src/host/limits.ts`](../../../../packages/sdk/src/host/limits.ts) - a 1 MiB window and 16 MiB frames, as VS Code's state channels use.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - `channel/frame` and `channel/credit` routed, and a joined message answered as if it had come whole.
- [`code://docs/sdk/AHP.md`](../../../../docs/sdk/AHP.md) and `UPSTREAM.md` - windowed delivery served on the non-root state channels.

## Verified

- `windowed.test.ts` covers the negotiation, frames, credit, order, the bound, the join and the reset.
- The sdk, server, computer, agent-claude and agent-acp suites passed on 2026-12-02, and #575 merged with `check` and `check-windows` green.

## Departures from the plan

- The result of `subscribe` or `reconnect` goes before the channel's `channel/snapshot`, as AHP 1.1.0's `SubscribeResult.flowControl` requires, through a `defer` hook `receive` runs after it writes a result. A windowed channel resumes with `recovery: 'snapshot'`.
- A deferred step that throws no longer answers the same id twice.

## Left for later

- The TCP channel of the same brief is its own plan, `host/20261202-0142-the-host-serves-tcp-channels`.
