---
title: A fetch grant keeps its port
status: todo
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/permissions.ts#L660-L668](../../../../packages/sdk/src/host/permissions.ts#L660-L668) - the fetch grant"
  - "[code://packages/sdk/src/access/permissionrules.ts#L224-L242](../../../../packages/sdk/src/access/permissionrules.ts#L224-L242) - the `WebFetch` match"
---

## Objective

A fetch grant and its label use `url.host`, so a grant for `http://localhost:3000/x` matches that port.

## Files

- `UPDATE: packages/sdk/src/host/permissions.ts:660-668` - `url.host` in the pattern and the label.
- `UPDATE: packages/sdk/test/host-permissions.test.ts` - the port cases.

## Steps

1. Build the pattern from `url.host` in place of `url.hostname`.
2. Keep the scheme for a URL that is not https.
3. Check that `matchesPermissionRule` matches `WebFetch(http://localhost:3000)` against that port only.

## Validation

- A grant for `http://localhost:3000/x` is `WebFetch(http://localhost:3000)`, and matches `http://localhost:3000/y`.
- It does not match `http://localhost/y`.
- `node tools/test-run.mjs packages/sdk/test/host-permissions.test.ts` passes.

## Resume
