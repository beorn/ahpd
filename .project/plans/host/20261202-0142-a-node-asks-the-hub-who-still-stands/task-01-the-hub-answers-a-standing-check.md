---
title: The hub answers a standing check
status: todo
depends: []
layer: "sdk sessions"
refs:
  - "[code://packages/sdk/src/sessions/nested.ts#L1322-L1330](../../../../packages/sdk/src/sessions/nested.ts#L1322-L1330) - the hub's answer to a node's request"
  - "[code://packages/sdk/src/host/queuedrain.ts#L268-L275](../../../../packages/sdk/src/host/queuedrain.ts#L268-L275) - `enqueue` relays"
  - "[code://packages/sdk/src/sessions/nested.ts#L1693-L1702](../../../../packages/sdk/src/sessions/nested.ts#L1693-L1702) - steering relayed"
---

## Objective

The hub offers `x-ahpd/standing-check` and answers it from the source it kept for each relayed message.

## Files

- `UPDATE: packages/sdk/src/sessions/nested.ts:1322-1330` - the hub answers `x-ahpd/standing-check`.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1693-1702` - a relayed steering message keeps its source.
- `UPDATE: packages/sdk/src/host/queuedrain.ts:268-275` - a relayed queued message keeps its source.
- `UPDATE: packages/sdk/src/host/handshake.ts` - the hub's `initialize` toward a node offers the check in `_meta`.
- `CREATE: packages/sdk/test/nested-standing.test.ts` - the hub's cases.

## Steps

1. Keep each relayed message's source principal by session and message id on the hub's transport to the node.
2. Offer `x-ahpd/standing-check` in the `_meta` of the hub's `initialize` toward a node.
3. Answer `admit` when the source stands, and `principal-removed` when it does not.
4. Answer `queued-origin-unknown` for a message with no kept source.
5. Start each new transport with no sources.

## Validation

- `nested-standing.test.ts`: the hub answers `admit`, then `principal-removed` after the person's removal.
- A message id the hub never relayed answers `queued-origin-unknown`.
- `node tools/test-run.mjs packages/sdk/test/nested-standing.test.ts` passes.

## Resume
