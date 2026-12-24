---
title: A plugin's turn reads as the session's owner
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L2261-L2283](../../../../packages/sdk/src/host/tooling.ts#L2261-L2283) - `readerOf`"
---

## Objective

A read of a plugin's scheme, from a turn a plugin sent into a session it does not own, is checked as the session's owner.

## Files

- `UPDATE: packages/sdk/src/host/tooling.ts:2261-2283` - add `readerOf` after `personOf`.
- `UPDATE: packages/sdk/src/host/tooling.ts:3203` - the read of a plugin's scheme asks `readerOf`, not `personOf`.
- `CREATE: packages/sdk/test/plugin-turn-reads-as-owner.test.ts` - the read as the owner, the refusal as the owner, and `chat:create` still the plugin's.

## Steps

1. Add `readerOf`, which returns the session's acting owner when `personOf` names a plugin that does not own the session.
2. Make the scheme read in `toolContext` ask `readerOf`.
3. Write the three tests.

## Validation

- `packages/sdk/test/plugin-turn-reads-as-owner.test.ts` holds three cases, and the two read cases fail without the change.
- `npx vitest run packages/sdk/test/plugin-turn-reads-as-owner.test.ts` passes.

## Resume

Done 2026-12-23.
