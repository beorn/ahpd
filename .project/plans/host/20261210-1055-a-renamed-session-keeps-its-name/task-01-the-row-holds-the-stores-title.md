---
title: The row holds the store's title
status: done
depends: []
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/host/catalogue.ts#L1664-L1727](../../../../packages/sdk/src/host/catalogue.ts#L1664-L1727) - `registerListedSession`, whose row title this task reads from the store first"
  - "[code://packages/sdk/src/sessions/catalog.ts#L164-L176](../../../../packages/sdk/src/sessions/catalog.ts#L164-L176) - where `givenTitle` joins the title helpers `titleFrom` and `normalizeTitle`"
  - "[code://packages/sdk/test/host-snapshots.test.ts#L289-L330](../../../../packages/sdk/test/host-snapshots.test.ts#L289-L330) - the restart case, beside the peer chat's"
---

## Objective

A row built for a session nobody runs says the title the store was given, and its default chat says the same.
A session the store holds no title for keeps the title its backend listed.

## Files

- `UPDATE: packages/sdk/src/sessions/catalog.ts` - `givenTitle`, the store's `customTitle` read as the session's own title: a name, or none for the empty string.
- `UPDATE: packages/sdk/src/host/catalogue.ts` - `registerListedSession` takes that title over `row.title`, and hands it to `storedChatsOf` as well.
- `UPDATE: packages/sdk/test/host-snapshots.test.ts` - the restart case: a rename, a second host on the same file, the listed row and the browsed state.

## Steps

1. Add `givenTitle(kept, id)` to `catalog.ts`, reading the empty `customTitle` as no title, as `spawn` does.
2. In `registerListedSession`, build `const title = givenTitle(kept, row.id) ?? row.title` and use it for the row and for `storedChatsOf`.
3. Add the case to `host-snapshots.test.ts`, beside the renamed peer chat's.

## Validation

- `npx vitest run packages/sdk/test/host-snapshots.test.ts` - the new case passes.
- The same case on the code before this change fails with the backend's summary as the row's title.
- `node scripts/boundary.mjs` - `@ahpd/sdk` declares no dependency it does not have.

## Resume

Done 2026-12-10.
