---
title: A quiet case gives the opening 2 s - implemented
date: 2026-11-30
refs:
  - "[code://packages/agent-acp/test/agent-acp-quiet.test.ts](../../../../packages/agent-acp/test/agent-acp-quiet.test.ts)"
---

The session/new case and the prompt case give the opening calls 2 s, so `initialize` answers inside the bound on a busy runner.

## What was built

- [`code://packages/agent-acp/test/agent-acp-quiet.test.ts`](../../../../packages/agent-acp/test/agent-acp-quiet.test.ts) - `AFTER_OPENING_MS`, 2 s, in the two cases, with a comment that says why.

## Verified

- `agent-acp-quiet.test.ts` passes on Linux through the test queue, 6 cases.

## Departures from the plan

- none.

## Left for later

- none.
