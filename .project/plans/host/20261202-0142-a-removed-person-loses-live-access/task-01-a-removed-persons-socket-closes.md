---
title: A removed person's socket closes
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host.ts#L2077-L2087](../../../../packages/sdk/src/host.ts#L2077-L2087) - the users watch"
  - "[code://packages/sdk/src/rpc.ts#L222](../../../../packages/sdk/src/rpc.ts#L222) - the peer's close"
  - "[code://packages/sdk/src/listen.ts#L329-L334](../../../../packages/sdk/src/listen.ts#L329-L334) - the Bun transport"
  - "[code://packages/sdk/src/listen.ts#L423](../../../../packages/sdk/src/listen.ts#L423) - the Deno transport"
  - "[code://packages/sdk/src/listen.ts#L529](../../../../packages/sdk/src/listen.ts#L529) - the Node transport"
---

## Objective

On a change of the users file, every connection whose principal no longer stands closes with code 4403 and reason `principal-removed`.

## Files

- `UPDATE: packages/sdk/src/host.ts:2077-2087` - the watch also opens while a connection has a signed-in principal, and closes the ones that no longer stand.
- `UPDATE: packages/sdk/src/rpc.ts:222` - the peer's close takes an optional code and reason.
- `UPDATE: packages/sdk/src/listen.ts:329-334` - each branch's transport `close` passes the code and reason to its socket.
- `CREATE: packages/sdk/test/users-removed-close.test.ts` - the cases in *Validation*.

## Steps

1. Open the users watch while any connection holds a principal with `standing`.
2. Ask the condition again in `replace`, where `watchingUsers` runs today.
3. On each change, find each connection whose principal answers `standing()` false.
4. Close it with 4403 and `principal-removed` through the peer.
5. Pass the code and reason through the transport `close` of the Bun, Deno and Node branches.
6. Let the normal close path release the connection's subscriptions.
7. Leave the running turns of that person as they are.

## Validation

- `users-removed-close.test.ts`: a signed-in client sees close 4403 `principal-removed` when its record leaves the file.
- Another signed-in client stays open, and gets no more updates for the closed one.
- A turn the removed person started runs to its end.
- A plugin's connection stays open.
- `node tools/test-run.mjs packages/sdk/test/users-removed-close.test.ts packages/sdk/test/users-gate-watch.test.ts` passes.

## Resume

Done 2026-12-02.
`node tools/test-run.mjs packages/sdk/test/users-removed-close.test.ts` and `packages/sdk/test/users-gate-watch.test.ts` pass.
The type check and `pnpm boundary` pass.
