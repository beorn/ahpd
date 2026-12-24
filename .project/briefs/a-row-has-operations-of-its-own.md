---
title: A row has operations of its own
created: 2026-12-23
refs:
  - git://1a5486bab - ahpd main when the facts were checked
  - "[code://packages/sdk/src/types/kinds.ts#L49-L103](../../packages/sdk/src/types/kinds.ts#L49-L103) - `KindOperation`: `input`, `confirmation`, `grant`, `offered` and `long`"
  - "[code://packages/sdk/src/types/lists.ts#L185](../../packages/sdk/src/types/lists.ts#L185) - a kind's `operations`, declared once"
  - "[code://packages/sdk/src/types/lists.ts#L297-L308](../../packages/sdk/src/types/lists.ts#L297-L308) - `ListOperation`, an operation another plugin adds onto kinds"
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/actions-config-lifecycle.md - section 1, a service's own actions, ways A, B and C
---

# A row has operations of its own

A service declares actions of its own, such as `migrate` or `create-admin { email }`.
Each needs its own form, confirmation and grant, so a client draws it and a role can allow one and not another.
A kind's operations are the same for every row today.

## What others do

Not researched for this brief.

## What ahpd has today

- **A kind declares its operations once**, at `registerKind`. Each has an `input` schema, a `confirmation`, a `grant`, `offered` and `long`.
- **`offered(record)`** shows or hides an operation on a row. A row cannot add one.
- **`registerOperation`** adds an operation onto kinds of another plugin, the same for every row.
- **Released surface:** `KindOperation` and `registerKind` shipped in `v0.16.0`.

## Who writes

- **`ahpio/ahpd` has no open PR**, at `1a5486bab`.

## The change

- A kind may answer a row's own operations, each a `KindOperation`, beside the ones it declares.
- The host lists them on the row, checks their `input`, asks their `confirmation` and checks their `grant`, as it does a declared operation.
- A row's operation cannot take the id of a declared one, or of `create`, `update`, `remove`, `start` or `stop`.

## Open points

1. **Their ids.** The review proposes `<kind>/action.<name>`.
2. **Their grants.** Whether a row's operation may name any grant, or only grants of its list's subject.
3. **Until then.** The review proposes one generic `action` operation on today's SDK, with one form and one grant for every action.
