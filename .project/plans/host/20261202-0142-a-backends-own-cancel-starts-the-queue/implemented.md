---
title: A backend's own cancel starts the queue - implemented
date: 2026-12-02
refs:
  - git://b12762335d913aaa8d4d57deedd8ed5783ac3d27
  - "[code://packages/sdk/src/host/queuedrain.ts](../../../../packages/sdk/src/host/queuedrain.ts)"
  - "[code://packages/server/src/config.ts](../../../../packages/server/src/config.ts)"
---

A daemon key, `queueAfterOwnCancel`, now decides whether a backend's own cancel starts the next queued message.
A refused `chat/turnStarted` is pinned as its own end.

## What was built

- [`code://packages/sdk/src/host/queuedrain.ts`](../../../../packages/sdk/src/host/queuedrain.ts) - under `start`, a `chat/turnCancelled` with no origin takes the steering out and starts the head of the queue.
- The key takes `wait` or `start`, and `wait` is the default.
- A cancel with a client's origin is a person's stop and starts nothing.
- [`code://packages/sdk/src/host/automations.ts`](../../../../packages/sdk/src/host/automations.ts) - an automation run's Stop counts as a person's stop.
- The host's stop for an agent turned off stays a cancel the drain holds, with the agent-off, paused and resumable-failure holds.
- No wire field is added to `chat/turnCancelled`.
- [`code://packages/server/src/config.ts`](../../../../packages/server/src/config.ts) - the key is a daemon key, with its flag and schema.
- [`code://docs/sdk/AHP.md`](../../../../docs/sdk/AHP.md) - a client that did not send a refused action applies nothing of it.
- `CHATS.md`, `HOST.md` and `CONFIGURE.md` document the key.
- A refused `chat/turnStarted` gets no `chat/error`, pinned by a test in `host-chats.test.ts`.
- The problem `a-refused-back-turn-stays-working-in-another-window` names ahpw's reducer as the cause.

## Verified

- `host-chats.test.ts`, `queued-standing.test.ts`, `automations.test.ts`, `host-input.test.ts` and `server-root-config.test.ts` cover the key and the refusal.
- Typecheck, boundary, and the sdk and server suites pass locally.

## Departures from the plan

- The rebase merged the daemon key lists with those of #590 and #593.

## Left for later

- The fix for the refused start is ahpw's own change - see [deferred.md](deferred.md).
