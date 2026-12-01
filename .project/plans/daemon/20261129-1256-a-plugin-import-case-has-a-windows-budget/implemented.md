---
title: A plugin import case has a Windows budget - implemented
date: 2026-11-29
refs:
  - "[code://tools/wait.ts#L21-L31](../../../../tools/wait.ts#L21-L31) - `IMPORT_CASE_MS`"
---

A case that imports a plugin's source as its work under test now has 60 s on Windows, and 20 s elsewhere.

## What was built

- [`code://tools/wait.ts#L21-L31`](../../../../tools/wait.ts#L21-L31) - `IMPORT_CASE_MS` per platform, with the Windows times that set it.

## Verified

- `packages/server/test/plugin-load.test.ts` 59 passed, `packages/server/test/plugin-ids.test.ts` 9 passed and `packages/agent-pi/test/agent-pi-lazy.test.ts` 1 passed, on Linux through the test queue.
- `pnpm typecheck` passed.

## Departures from the plan

- None.

## Left for later

- `check-windows` runs on the PR.
