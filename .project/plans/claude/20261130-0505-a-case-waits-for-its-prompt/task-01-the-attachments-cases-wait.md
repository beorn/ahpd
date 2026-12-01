---
title: The attachments cases wait for their prompts
status: implemented
depends: []
layer: "test"
refs:
  - "[code://packages/agent-claude/test/attachments.test.ts](../../../../packages/agent-claude/test/attachments.test.ts) - the mock and its cases"
---

## Objective

Each attachments case waits for its prompts, and its reader pushes to its own array.

## Files

- `UPDATE: packages/agent-claude/test/attachments.test.ts` - the reader, and each check of a prompt.

## Steps

1. Make the reader keep the array of the case that started its query.
2. Wrap each check of a prompt in `vi.waitFor`.
3. Keep `settle` for each check that a prompt has not come yet.
4. Before a case sends a second message, wait for the first prompt.
5. Run `packages/agent-claude/test/attachments.test.ts` through the test queue.

## Validation

- The file passes through the test queue.
- `check` and `check-windows` pass on the PR.

## Resume

- Built on 2026-11-30: `heard` in every check of a prompt, and a reader that keeps its case's array.
- `attachments.test.ts` passes through the test queue, 10 cases.
