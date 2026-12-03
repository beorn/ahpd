---
title: A patch keeps an unknown nested field
status: done
depends: []
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/automations/automations.ts#L776-L826](../../../../packages/sdk/src/automations/automations.ts#L776-L826) - the patch"
  - "[code://packages/server/src/scheduled.ts#L285-L305](../../../../packages/server/src/scheduled.ts#L285-L305) - the automation file"
  - https://github.com/microsoft/agent-host-protocol/blob/5c4fd945/types/channels-automation/actions.ts#L25-L29 - what the protocol says
---

## Objective

A test pins that an automation keeps an unknown nested field through a patch that does not name its object, the store and its file.

## Files

- `UPDATE: packages/server/test/` - the scheduled automations suite; find it with `rg -ln "scheduled" packages/server/test`.

## Steps

1. Create an automation whose trigger holds an unknown nested field.
2. Patch its title only, then read the file back through a new store.
3. Patch the trigger whole, and check that the field goes, as a replacement object does.

## Validation

- The unknown field survives the title patch and the reload.
- A patch that carries the trigger replaces it whole.

## Resume

Built.
One test in `packages/server/test/automation-files.test.ts` creates an automation whose trigger's schedule holds `vendor: { mode: kept }`.
A title-only patch keeps it, and a new store built from the file reads it back, so the field survives the store and its file.
A patch that carries the trigger replaces it whole, and another new store reads a trigger with no `vendor`.
The test file passes, as do `tsc --noEmit` and `pnpm boundary`.
No change was needed in `automations.ts` or `scheduled.ts`: the top-level spread already leaves an unnamed object alone and a named one replaces it whole.