---
title: The opening has 2 s
status: implemented
depends: []
layer: "test"
refs:
  - "[code://packages/agent-acp/test/agent-acp-quiet.test.ts#L72-L82](../../../../packages/agent-acp/test/agent-acp-quiet.test.ts#L72-L82) - the two cases"
---

## Objective

The session/new case and the prompt case set `openingQuietMs` to 2 s.

## Files

- `UPDATE: packages/agent-acp/test/agent-acp-quiet.test.ts:72-82` - the bound of the two cases, and a comment on why.

## Steps

1. Set `openingQuietMs` to 2 s in the session/new case and in the prompt case.
2. Say in a comment that `initialize` took 301 ms on a busy Windows runner.
3. Run `packages/agent-acp/test/agent-acp-quiet.test.ts` through the test queue.

## Validation

- The file passes through the test queue.
- `check-windows` passes on the PR.

## Resume

- Built on 2026-11-30: `AFTER_OPENING_MS`, 2 s, in the two cases.
- `agent-acp-quiet.test.ts` passes on Linux through the test queue, 6 cases.
