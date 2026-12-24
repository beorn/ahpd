---
title: A change during the first read reaches the subscriber
status: done
depends: []
layer: "sdk lists"
refs:
  - "[code://packages/sdk/src/lists/channel.ts#L196](../../../../packages/sdk/src/lists/channel.ts#L196) - the held set"
  - "[code://packages/sdk/src/lists/channel.ts#L335-L383](../../../../packages/sdk/src/lists/channel.ts#L335-L383) - `watched`, `tell`, `changed`"
  - "[code://packages/sdk/src/lists/channel.ts#L521-L537](../../../../packages/sdk/src/lists/channel.ts#L521-L537) - `snapshot`"
  - "[code://packages/sdk/test/lists.test.ts#L210-L235](../../../../packages/sdk/test/lists.test.ts#L210-L235) - the case"
---

## Objective

A row that changes between the moment a subscriber's snapshot starts reading and the moment it is answered reaches that subscriber, once, after the snapshot.
A change is never dropped because the URI was not yet in the channel's `shown` map.

## Files

- `UPDATE: packages/sdk/src/lists/channel.ts` - `during`, and the split of `changed` into `tell` and the loop that holds a key for a URI being read.
- `UPDATE: packages/sdk/test/lists.test.ts` - a kind whose `list()` waits on a gate, and the case that changes a row while it waits.

## Steps

1. Keep, per URI, the keys that changed while its snapshot was read.
2. Count a URI being read among the watched ones, so `changed` finds it.
3. Hold the key for such a URI instead of sending, because nothing has been sent there yet.
4. When the rows are read, record the snapshot's ids and tell each held key once, against them.
5. Leave the host's replay to put the action after the snapshot: it already reads `fromSeq` before asking the plugin.

## Validation

- The case subscribes, waits until `list()` has begun, changes the row, and then lets the read finish.
- The subscriber is sent `x-ahpd-things/changed` for that row, carrying the new record, after its snapshot.
- With `packages/sdk/src/lists/channel.ts` at the commit before this one, the case fails and the other three pass.
- `packages/sdk/test/lists.test.ts`, `plugin-channel.test.ts` and `tunnels-channel.test.ts` pass, 27 of 27, and `pnpm typecheck` passes.

## Resume

Built on 2026-12-24. The held set is keyed by URI; a change is told once per URI, to every reader of it.
