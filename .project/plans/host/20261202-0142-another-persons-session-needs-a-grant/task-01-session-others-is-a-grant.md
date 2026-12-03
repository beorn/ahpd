---
title: session:others is a grant
status: done
depends: []
layer: "sdk access"
refs:
  - "[code://packages/sdk/src/access/users.ts#L138-L150](../../../../packages/sdk/src/access/users.ts#L138-L150) - the `session` operations and their groups"
  - "[code://packages/sdk/src/access/users.ts#L30-L41](../../../../packages/sdk/src/access/users.ts#L30-L41) - the built-in roles"
---

## Objective

`session:others` is an operation of the `session` subject in no group, so only `*:*`, `session:*` or its own name grant it.

## Files

- `UPDATE: packages/sdk/src/access/users.ts:138-150` - `others` joins the operations, in neither `read` nor `write`.
- `UPDATE: packages/sdk/test/users-gate-tables.test.ts` - the grant cases.

## Steps

1. Add `others` to the `session` operations with no group.
2. Keep `member` and `guest` as they are, so neither holds it.
3. Check that the operations table still lists every operation once.

## Validation

- A case: `admin` and a role with `session:*` hold `session:others`; `member` and `guest` do not.
- A case: a role with `session:read` and `session:write` does not hold it.
- `node tools/test-run.mjs packages/sdk/test/users-gate-tables.test.ts` passes.

## Resume
