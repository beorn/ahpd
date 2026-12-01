---
title: A vault case has a Windows budget - implemented
date: 2026-11-30
refs:
  - "[code://packages/server/test/vault-port.test.ts](../../../../packages/server/test/vault-port.test.ts)"
---

On Windows a daemon start in `vault-port.test.ts` has 40 s before its kill, and a case has 40 s for each start it makes.
Linux and macOS keep 15 s and 20 s.

## What was built

- [`code://packages/server/test/vault-port.test.ts`](../../../../packages/server/test/vault-port.test.ts) - `START_MS` for the kill in `cli`, and `caseMs` for each case's budget.

## Verified

- `vault-port.test.ts` passes on Linux through the test queue, 2 cases.
- `pnpm typecheck` passes.

## Departures from the plan

- A case on Windows has 5 s more than its starts, so a start's kill comes before vitest's timeout.

## Left for later

- none.
