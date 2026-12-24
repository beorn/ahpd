---
title: A backend hears that a session is watched - implemented
date: 2026-12-18
refs:
  - git://eabbe7862
  - "[code://packages/sdk/src/types/session.ts](../../../../packages/sdk/src/types/session.ts)"
  - "[code://packages/sdk/src/host/sessiongc.ts](../../../../packages/sdk/src/host/sessiongc.ts)"
  - "[code://packages/sdk/src/host/sessionmethods.ts](../../../../packages/sdk/src/host/sessionmethods.ts)"
  - "[code://packages/sdk/src/host/handshake.ts](../../../../packages/sdk/src/host/handshake.ts)"
  - "[code://packages/sdk/src/host/spawn.ts](../../../../packages/sdk/src/host/spawn.ts)"
  - "[code://packages/sdk/test/session-watched.test.ts](../../../../packages/sdk/test/session-watched.test.ts)"
---

A backend session can now implement `watched(on: boolean)` to learn when its first client subscribes and when its last client leaves.
A session restarted while watched receives `watched(true)` on the replacement object, and a disposed session leaves without a call.

## What was built

- [`code://packages/sdk/src/types/session.ts`](../../../../packages/sdk/src/types/session.ts) - optional `Session.watched?(on: boolean): void` and its contract.
- [`code://packages/sdk/src/host/sessiongc.ts`](../../../../packages/sdk/src/host/sessiongc.ts) - `told` set, `tellOne`, `tellAll`, `sessionBorn`, and `watched` calls from `sessionWatched` and `sessionUnwatched`.
- [`code://packages/sdk/src/host/sessionmethods.ts`](../../../../packages/sdk/src/host/sessionmethods.ts) - calls `sessionWatched` after `activeSubscriptions.add` on each subscribe branch.
- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - calls `sessionWatched` after `activeSubscriptions.add` on initial subscriptions and reconnect.
- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - calls `sessionBorn` so replacement and woken sessions hear `watched(true)` when watched.
- [`code://packages/sdk/test/session-watched.test.ts`](../../../../packages/sdk/test/session-watched.test.ts) - nine tests covering subscribe, unsubscribe, close, reconnect, chat channels, throws, dispose, restart and sessions without `watched`.

## Verified

- `packages/sdk/test/session-watched.test.ts` (9 passed) and `packages/sdk/test/session-gc.test.ts` (9 passed).
- `tsc -p packages/sdk` passed with zero errors.

## Departures from the plan

- Subscribe ordering - `sessionWatched` now also runs right after `activeSubscriptions.add` in `sessionmethods.ts` and `handshake.ts`, because `snapshotOf` runs before the subscription joins `activeSubscriptions`.
- Restart and spawn path - `sessionBorn` in `spawn.ts` notifies every newly spawned chat of a watched session, covering restarts, relaunches and wakes.

## Left for later

- None.
