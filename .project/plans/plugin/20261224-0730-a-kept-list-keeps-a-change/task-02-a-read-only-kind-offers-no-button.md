---
title: A read-only kind offers no button
status: done
depends: []
layer: "sdk kinds and lists"
refs:
  - "[code://packages/sdk/src/types/lists.ts#L140-L150](../../../../packages/sdk/src/types/lists.ts#L140-L150) - `readOnly` on `ListKind`"
  - "[code://packages/sdk/src/kinds/operations.ts#L147-L206](../../../../packages/sdk/src/kinds/operations.ts#L147-L206) - `kindOperations`"
  - "[code://packages/sdk/src/kinds/operations.ts#L208-L220](../../../../packages/sdk/src/kinds/operations.ts#L208-L220) - `kindOffers`"
  - "[code://packages/sdk/test/lists.test.ts#L237-L252](../../../../packages/sdk/test/lists.test.ts#L237-L252) - the case"
---

## Objective

A kind whose list a host keeps declares `readOnly: true`.
The host lists no `<kind>/create`, `<kind>/update` or `<kind>/remove` for it in `ahpd.channels`, and no row of it offers one, so a client draws no button that the list would refuse.
The kind's own verbs, where it has any, stay as they are.

## Files

- `UPDATE: packages/sdk/src/types/lists.ts` - `ListKind.readOnly`.
- `UPDATE: packages/sdk/src/kinds/operations.ts` - `KindShape.readOnly`, skipped in `kindOperations` and `kindOffers`.
- `UPDATE: packages/sdk/src/plugins/validate.ts` - the refusal of a read-only kind that declares a write.
- `UPDATE: packages/sdk/test/lists.test.ts` - a read-only kind with one row.
- `UPDATE: packages/sdk/test/plugin-lists.test.ts` - the refusal, and the two accepted forms.

A kind marked `readOnly` that declares a create, an update or a remove is refused when it is declared,
as @cto ruled: one way is said out loud, and an empty `operations` list does not mean readOnly.

## Steps

1. Declare `readOnly` on `ListKind` and on `KindShape`.
2. List create, update and remove only where the kind is not read-only.
3. Offer update and remove on a row only where the kind is not read-only.
4. Test both the channel's `kinds` entry and a row's `operations`.

## Validation

- The entry for the read-only kind has an empty `operations`, and its row has an empty `operations`.
- With `packages/sdk/src/kinds/operations.ts` at the commit before this one, the case fails and the other four pass.
- The tunnels channel's tests pass unchanged, 27 of 27 across the three files, and `pnpm typecheck` passes.

## Resume

Built on 2026-12-24. `invoke` is still required of a read-only kind, and is reached only through the kind's own verbs.
