---
title: The host calls watched on a session's first watcher and its last
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/sessiongc.ts#L157-L181](../../../../packages/sdk/src/host/sessiongc.ts#L157-L181) - the two calls each watch passes through"
  - "[code://packages/sdk/src/types/session.ts#L445](../../../../packages/sdk/src/types/session.ts#L445) - the interface that gets the optional method"
---

## Objective

A session that has `watched` hears `true` when its first watcher arrives and `false` when its last watcher leaves.
A session without the method works as before.

## Files

- `UPDATE: packages/sdk/src/types/session.ts:445` - add the optional `watched?(on: boolean): void` to `Session`, with its contract.
- `UPDATE: packages/sdk/src/host/sessiongc.ts:157-181` - keep the set of sessions told as watched, and call `watched` where the answer of `hasSessionSubscribers` changes.
- `UPDATE: packages/sdk/src/host.ts` - tell a session that replaces a watched one, on restart, that it is watched.
- `CREATE: packages/sdk/test/session-watched.test.ts` - the cases of *Validation*.

## Steps

1. Add `watched?(on: boolean): void` to `Session` in `types/session.ts`, and document when the host calls it.
2. Add a `told` set of session URIs to the session GC module in `sessiongc.ts`.
3. In `sessionWatched`, call `watched(true)` when a client watches the URI and `told` lacks it, then add the URI.
4. In `sessionUnwatched`, call `watched(false)` when the URI is in `told` and no longer watched, then remove the URI.
5. Catch a throw from `watched`, and write it to the host log at `warn`.
6. Remove a URI from `told` when the host disposes or removes its session, with no call.
7. On a restart, call `watched(true)` on the new session object when its URI is in `told`.
8. Write the cases of *Validation* in `session-watched.test.ts`, with a real host and a fake backend.

## Validation

- `packages/sdk/test/session-watched.test.ts`: a first subscribe calls `true` once; a second subscribe calls nothing.
- The same file: the last unsubscribe, a closed connection, and a reconnect that drops the channel each call `false` once.
- The same file: a watch of a chat channel of the session counts as a watch of the session.
- The same file: a `watched` that throws leaves the subscribe working.
- `pnpm typecheck` passes, and `node tools/test-run.mjs packages/sdk` passes.

## Resume

