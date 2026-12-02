---
title: The case keeps its rows for 60 s
status: implemented
depends: []
layer: "test"
refs:
  - "[code://packages/agent-acp/test/agent-acp-catalog.test.ts#L974-L986](../../../../packages/agent-acp/test/agent-acp-catalog.test.ts#L974-L986) - `record`"
  - "[code://packages/agent-acp/test/agent-acp-catalog.test.ts#L1013-L1024](../../../../packages/agent-acp/test/agent-acp-catalog.test.ts#L1013-L1024) - the case"
---

## Objective

The case's record keeps a find's rows for 60 s, so the third find reuses them on a busy runner.

## Files

- `UPDATE: packages/agent-acp/test/agent-acp-catalog.test.ts:974-1024` - `record` takes the options to add, and the case passes `findFreshMs`.

## Steps

1. Let `record` take a `findFreshMs` for the agent it makes.
2. Pass `findFreshMs: 60_000` in the case, with a comment that the case checks the reuse.
3. Run `packages/agent-acp/test/agent-acp-catalog.test.ts` through the test queue.

## Validation

- The file passes through the test queue.
- `check-windows` passes on the PR.

## Resume

- Built on 2026-11-30: `record` takes `findFreshMs`, and the case passes 60 s.
- `agent-acp-catalog.test.ts` passes on Linux through the test queue, 132 cases.
