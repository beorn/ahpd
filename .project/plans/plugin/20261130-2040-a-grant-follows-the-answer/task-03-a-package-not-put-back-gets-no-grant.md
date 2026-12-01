---
title: A package not put back gets no grant
status: implemented
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/install.ts#L1153-L1162](../../../../packages/server/src/install.ts#L1153-L1162) - `unput` after a refused listing"
  - "[code://packages/server/src/install.ts#L1197-L1222](../../../../packages/server/src/install.ts#L1197-L1222) - the comparison skips the SDK and an unreadable manifest only"
---

## Objective

An update does not compare, ask about or grant a package that failed its check and could not be put back.

## Files

- `UPDATE: packages/server/src/install.ts:1197` - skip `one.name` when `unput.has(one.name)`.
- `UPDATE: packages/server/test/` - the update suite that covers `listedMismatch`; find it with `rg -ln "could not put" packages/server/test`.

## Steps

1. Add `|| unput.has(one.name)` to the skip at `install.ts:1197`.
2. Add a case: a listed package whose version does not match its listing, whose put-back fails, run with `--grant`.

## Validation

- The case writes no grant for the package and still throws the "could not put back" error.
- The suite passes with `node tools/test-run.mjs <the update suite>`.

## Resume

- Built. The comparison loop in `updatePlugins` skips a name in `unput`.
- The case is in `packages/server/test/plugin-install.test.ts` beside the put-back case; it fails on the old code with the grant written.
