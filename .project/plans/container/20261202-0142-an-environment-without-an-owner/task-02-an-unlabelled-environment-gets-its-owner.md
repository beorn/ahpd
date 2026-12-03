---
title: An unlabelled environment gets its owner from a setting
status: todo
depends: [task-01-how-a-window-makes-an-environment.md]
layer: "computer, docs"
refs:
  - "[code://packages/computer/src/environments.ts#L184-L223](../../../../packages/computer/src/environments.ts#L184-L223) - `refuseAnotherOwner` and `refuseOwnerlessRemoval`"
  - "[code://packages/computer/src/owners.ts#L253-L300](../../../../packages/computer/src/owners.ts#L253-L300) - `claimOwned` and `claimAdopted`"
---

## Objective

`devcontainer.environmentOwner` decides who owns an environment with no owner label: `host`, the default, or `person`, the first person who connects.

## Files

- `UPDATE: packages/computer/src/plugin.ts` - read and validate the option `devcontainer.environmentOwner`, `host` or `person`, default `host`.
- `UPDATE: packages/computer/src/environments.ts:184-223` - read the owner from `computers.json` when the volume has no label.
- `UPDATE: packages/computer/src/owners.ts` - claim the first connecting principal for an unlabelled environment under `person`.
- `UPDATE: packages/computer/test/environments.test.ts` - both values, a second person refused, and the removal rule.
- `UPDATE: docs/plugins/CONTAINERS.md` - the option and its two values.

## Steps

1. Read the plan's *Answers* from task 01, and stop and ask Softov if any row changes these steps.
2. Validate `devcontainer.environmentOwner`, and refuse any value but `host` and `person` at load.
3. Keep today's behaviour under `host`: no owner, charged to the host, removed only by `root:`.
4. Record the connecting principal as the owner under `person`, on the first connect to an unlabelled environment.
5. Refuse a later connect or removal by another principal, with the words `refuseAnotherOwner` uses.
6. Document the option and its risk in `CONTAINERS.md`.

## Validation

- `packages/computer/test/environments.test.ts`: `host` leaves no owner; `person` records the first principal and refuses the second.
- `pnpm --filter @ahpd/computer test`, green.

## Resume

