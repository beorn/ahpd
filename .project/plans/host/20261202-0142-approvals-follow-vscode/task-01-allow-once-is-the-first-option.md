---
title: Allow Once is the first option
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/permissions.ts#L32-L43](../../../../packages/sdk/src/host/permissions.ts#L32-L43) - `CONFIRMATION_OPTIONS`"
---

## Objective

The fallback options list Allow Once, then Allow in this Session, then Skip.

## Files

- `UPDATE: packages/sdk/src/host/permissions.ts:32-43` - the order and the comment.
- `UPDATE: packages/sdk/test/host-permissions.test.ts` - the order case.

## Steps

1. Put `ALLOW_ONCE_OPTION` first in `CONFIRMATION_OPTIONS`.
2. Rewrite the comment, which says the session grant is first, and link VS Code's lines.
3. Update each test that reads the old order.

## Validation

- A fallback question's options read Allow Once, Allow in this Session, Skip.
- `node tools/test-run.mjs packages/sdk/test/host-permissions.test.ts` passes.

## Resume
