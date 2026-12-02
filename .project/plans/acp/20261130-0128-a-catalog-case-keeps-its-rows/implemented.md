---
title: A catalog case keeps its rows - implemented
date: 2026-11-30
refs:
  - "[code://packages/agent-acp/test/agent-acp-catalog.test.ts](../../../../packages/agent-acp/test/agent-acp-catalog.test.ts)"
---

A case that finds a session in a recorded folder keeps the rows of its first find for 60 s. A slow listing between its finds no longer lists the folder again.

## What was built

- [`code://packages/agent-acp/test/agent-acp-catalog.test.ts`](../../../../packages/agent-acp/test/agent-acp-catalog.test.ts) - `record` takes `findFreshMs`, and the case passes `60_000` with a comment that says why.

## Verified

- `agent-acp-catalog.test.ts` passes on Linux through the test queue, 132 cases.

## Departures from the plan

- none.

## Left for later

- none.
