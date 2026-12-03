---
title: A node asks before a message starts
status: todo
depends: [task-01-the-hub-answers-a-standing-check.md]
layer: "sdk host, server"
refs:
  - "[code://packages/sdk/src/host/queuedrain.ts#L162-L164](../../../../packages/sdk/src/host/queuedrain.ts#L162-L164) - the drain of a relayed chat"
  - "[code://packages/server/src/commands/options.ts#L640-L646](../../../../packages/server/src/commands/options.ts#L640-L646) - an option's declaration"
---

## Objective

A node asks the hub before a relayed queued or steering message starts, and holds it with a waiting activity while the answer is unknown.
The ask and hold times come from the `standingCheck` setting.

## Files

- `UPDATE: packages/sdk/src/host/queuedrain.ts` - the node's drain asks before it starts, and holds or ends the message.
- `UPDATE: packages/sdk/src/types/host.ts` - `HostOptions.standingCheck`.
- `UPDATE: packages/server/src/commands/options.ts` - the `standingCheck` option, with beorn's values as defaults.
- `UPDATE: packages/sdk/test/nested-standing.test.ts` - the node's cases.

## Steps

1. Declare `standingCheck` with `askAfterMs` `[0, 250, 1000]`, `askLimitMs` `2000` and `drainAfterMs` `[30000, 120000]`.
2. Ask the hub before a relayed queued message starts on the node.
3. Ask the hub before a relayed steering message reaches a running turn.
4. Start the message on `admit`.
5. End it `rejected` with the hub's answer as `errorType` on `principal-removed` or `queued-origin-unknown`.
6. Hold it on no answer or a wrong shape, after the asks the setting names.
7. Show "Waiting for the hub to confirm standing" as the chat's activity while it holds.
8. Drain the held message again after each `drainAfterMs` time, and on the hub's next `initialize`.

## Validation

- A node starts a message on `admit`, and ends it `rejected` on `principal-removed`.
- With a hub that does not answer, the message holds with the activity, and starts after the hub answers `admit`.
- A setting with shorter times shortens the asks.
- `node tools/test-run.mjs packages/sdk/test/nested-standing.test.ts` passes.

## Resume
