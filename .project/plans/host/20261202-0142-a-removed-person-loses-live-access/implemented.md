---
title: A removed person loses live access - implemented
date: 2026-12-02
refs:
  - git://7fd85ecca
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts)"
  - "[code://packages/sdk/src/host/queuedrain.ts](../../../../packages/sdk/src/host/queuedrain.ts)"
  - "[code://packages/sdk/src/host/lifecycle.ts](../../../../packages/sdk/src/host/lifecycle.ts)"
  - "[code://packages/server/src/commands/user.ts](../../../../packages/server/src/commands/user.ts)"
---

A person removed from the users file no longer keeps a live connection, or a turn waiting in a queue.
Their socket closes with 4403 `principal-removed`, and a running turn goes on.
A queued message of theirs ends `rejected`, and the next message starts.

## What was built

- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - the users file watch also opens while a signed-in connection stands on it.
  When the file changes, each connection whose person it no longer holds is closed.
- `close(code, reason)` in `packages/sdk/src/rpc.ts` and `listen.ts` goes through the peer and every transport: Node's `ws`, Bun and Deno.
- [`code://packages/sdk/src/host/queuedrain.ts`](../../../../packages/sdk/src/host/queuedrain.ts) - a queued turn keeps the principal that queued it.
- [`code://packages/sdk/src/host/lifecycle.ts`](../../../../packages/sdk/src/host/lifecycle.ts) - `beginOrRun` reads that person's standing at the start and again before the backend gets the message.
- [`code://packages/server/src/commands/user.ts`](../../../../packages/server/src/commands/user.ts) - `ahpd user rm` says the live connections are closed.
- `docs/sdk/AUTHENTICATION.md` and `docs/updates/v0_17.md` say a removal closes the sockets, and a role change applies to new subscriptions only.

## Verified

- `users-removed-close.test.ts` and `queued-standing.test.ts` (new), and a `user rm` case in `server-commands.test.ts`.
- The close test runs on Node's listener.
  The Bun and Deno branches only pass the code and reason through.
- The sdk, server and computer suites pass.

## Departures from the plan

- none

## Left for later

- The final verification checklist runs by hand, including the close on Bun and Deno.
