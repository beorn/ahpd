---
title: A manager reaches its workers - implemented
date: 2026-12-22
refs:
  - "[code://packages/bot/src/managers.ts](../../../../packages/bot/src/managers.ts)"
  - "[code://packages/bot/test/bot-managers.test.ts](../../../../packages/bot/test/bot-managers.test.ts)"
---

A bot names its manager in `manager`, and each manager reaches every bot below it.
A turn a manager sent into a worker's private session wakes the manager with `wake-worker.md`, unless the worker says `wakesManager: false`.

## What was built

- `managers.ts`: each bot's reach is its own `reaches` and its subtree, set with `seatReaches` where it moved; `turnEnded` wakes the manager.
- `managerChecked` in the provider, and the workers moved up when a manager is removed.
- The `turn_end` ear in the plugin, which reads the turn's delegation.
- `PrivateSessions.botOf`, and the template `wake-worker.md`.

## Verified

- 6 cases in `bot-managers.test.ts` pass, and the `bot_update` case covers `manager` and `wakesManager`.
- Without the wake, without the sender check, or without the subtree, a case fails.
- `pnpm typecheck` passes.
- In `packages/sdk` and `packages/bot`, 11 cases in 8 files fail on main as well.

## Departures from the plan

- none.

## Left for later

- A turn sent from a session the manager started wakes no manager.
