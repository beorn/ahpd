---
title: A renewed token is not said expired - implemented
date: 2026-11-30
refs:
  - git://2eb67603d
  - "[code://packages/sdk/src/host/handshake.ts](../../../../packages/sdk/src/host/handshake.ts)"
---

A targeted token that a client renews while the backend is still answering its expiry no longer draws `auth/required` with reason `expired` for that client. A chat that throws on an expiry is now logged once, with its session, its resource and its error. The client is still told.

## What was built

- [`code://packages/sdk/src/host/handshake.ts#L226-L237`](../../../../packages/sdk/src/host/handshake.ts#L226-L237) - `expireToken` checks `connection.tokens.has(key)` after `expiredOnServer` answers, so a renewal under the same key keeps the notice from going out.
- [`code://packages/sdk/src/host/handshake.ts#L245-L261`](../../../../packages/sdk/src/host/handshake.ts#L245-L261) - the chat `.catch` in `expiredOnServer` logs the error at warn with the session and the resource, then answers false as before.
- [`code://packages/sdk/test/authenticate-target.test.ts`](../../../../packages/sdk/test/authenticate-target.test.ts) - a renewal that answers after an expiry, and a chat that throws, each with its log and its `auth/required`.

## Verified

- `packages/sdk/test/authenticate-target.test.ts` through the queue: 12 passed, including the two new cases.
- The renewal case was run with the `connection.tokens.has(key)` check removed: it failed, then passed once the check was restored.
- `pnpm typecheck` under the typecheck lock: no errors.

## Departures from the plan

- none

## Left for later

- none
