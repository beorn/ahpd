---
title: An older hub is refused
status: done
depends: [task-02-a-node-asks-before-a-message-starts.md]
layer: "sdk host, docs"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L570-L580](../../../../packages/sdk/src/host/handshake.ts#L570-L580) - where the hub's `initialize` `_meta` is read"
---

## Objective

A node refuses queued work from a hub whose `initialize` does not offer the check, as `hub-no-standing-capability`.

## Files

- `UPDATE: packages/sdk/src/host/queuedrain.ts` - the refusal.
- `UPDATE: packages/sdk/test/nested-standing.test.ts` - the older hub's case.
- `UPDATE: CHANGELOG.md` - a hub and its nodes update together.

## Steps

1. Read whether the hub's `initialize` offered `x-ahpd/standing-check`.
2. End a relayed queued or steering message `rejected` with `hub-no-standing-capability` when it did not.
3. Write the release note.

## Validation

- A hub that offers no check gets `hub-no-standing-capability` for a queued message.
- `node tools/test-run.mjs packages/sdk/test/nested-standing.test.ts` passes.

## Resume
