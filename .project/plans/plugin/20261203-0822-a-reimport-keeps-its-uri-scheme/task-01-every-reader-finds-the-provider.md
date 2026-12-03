---
title: Every reader finds the provider at each call
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host.ts#L1457](../../../../packages/sdk/src/host.ts#L1457) - the resource read"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L74](../../../../packages/sdk/src/host/resourcemethods.ts#L74) - the resource commands"
  - "[code://packages/sdk/src/host/admission.ts#L345](../../../../packages/sdk/src/host/admission.ts#L345) - the gate"
  - "[code://packages/sdk/src/host/root.ts#L683](../../../../packages/sdk/src/host/root.ts#L683) - the root"
---

## Objective

A test proves that no part of the host keeps a resource provider or a plugin channel past a `replace`.
What keeps one is changed to read at each call.

## Files

- `UPDATE: packages/sdk/src/host.ts` - any reader that keeps a provider or a watch reads at each call instead.
- `CREATE: packages/sdk/test/host-provider-swap.test.ts` - a host built with one provider for `probe`, replaced with another.

## Steps

1. Search `packages/sdk/src` for every read of `resourceProviders`, `channels` and a provider method kept in a variable or a closure.
2. Change each kept reference to a read of `options` at each call.
3. List in *Resume* each watch or other per-client state, and what a swap does to it.
4. Read `probe:x`, replace the provider for `probe`, read `probe:x` again, and expect the second answer.
5. Subscribe a client to the plugin's channel, swap it, and expect the new channel's updates.

## Validation

- `host-provider-swap.test.ts` passes with `portMoved` relaxed for the test, as task 02 does it.
- `npm test -w packages/sdk` passes.

## Resume

- **Done 2026-12-03:** every reader of `resourceProviders` already read `options` at each call: the resource read, the resource commands, the gate, the root and `attachWatch`. `wireChannels` sets a channel's functions again on each `replace`, so a plugin's channel already swapped before this plan.
- **Found:** a resource watch keeps the watcher its first subscribe started, on the old provider. `moveWatches` in `host.ts` closes each one on a swapped scheme and starts it again on the new provider, for each reader still subscribed.
- **Departure:** the cases are in `host-replace.test.ts`, beside the other `replace` cases, not in a new file. There is no channel case, because a channel swap is not new here.
