---
title: The dropped keys are not declared
status: done
depends: []
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/vscoderootconfig.ts#L112](../../../../packages/sdk/src/vscoderootconfig.ts#L112) - `sessionSyncEnabled`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L392](../../../../packages/sdk/src/vscoderootconfig.ts#L392) - `sessionCatalogEnabled`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L433-L453](../../../../packages/sdk/src/vscoderootconfig.ts#L433-L453) - the three `*MultiRootEnabled` keys"
  - "[code://docs/server/USERS.md#L116](../../../../docs/server/USERS.md#L116) - the four settings VS Code pushes"
  - "[code://docs/server/CONFIGURE.md#L161](../../../../docs/server/CONFIGURE.md#L161) - a window pushes the terminal rules"
---

## Objective

The schema no longer declares the five keys VS Code dropped, and the docs say who pushes `terminalAutoApproveRules` now.

## Files

- `UPDATE: packages/sdk/src/vscoderootconfig.ts:112` - remove `sessionSyncEnabled`.
- `UPDATE: packages/sdk/src/vscoderootconfig.ts:392` - remove `sessionCatalogEnabled`.
- `UPDATE: packages/sdk/src/vscoderootconfig.ts:433-453` - remove `copilotMultiRootEnabled`, `claudeMultiRootEnabled` and `codexMultiRootEnabled`.
- `UPDATE: packages/sdk/src/vscoderootconfig.ts:491` - say in the comment of `terminalAutoApproveRules` that VS Code no longer declares it, and why ahpd keeps it.
- `UPDATE: docs/server/USERS.md:116` - VS Code pushes three of the four settings; ahpw and windows before 1.148 push the terminal rules.
- `UPDATE: docs/server/CONFIGURE.md:161` - the same correction.
- `UPDATE: packages/sdk/test/root-config.test.ts` - the removed keys, and a push of one kept.
- `UPDATE: UPSTREAM.md:85-92` - tick the box, with `terminalAutoApproveRules` kept on Softov's word.

## Steps

1. Remove the five properties.
2. Keep `terminalAutoApproveRules` declared and read, and write why in its comment.
3. Correct the two docs lines.
4. Add a case: the root config keeps a pushed `sessionSyncEnabled` and reads it back.

## Validation

- `root-config.test.ts` passes with the five keys absent from the schema.
- A pushed `claudeMultiRootEnabled` reads back in the root config.
- `node tools/test-run.mjs packages/sdk/test/root-config.test.ts` passes.

## Resume

The build removed `sessionSyncEnabled`, `sessionCatalogEnabled`, `copilotMultiRootEnabled`, `claudeMultiRootEnabled` and `codexMultiRootEnabled` from `vscoderootconfig.ts`.
The comment of `terminalAutoApproveRules` says VS Code dropped it at 1.148 (`661626d0e72f`) and why ahpd keeps it.
`USERS.md` and `CONFIGURE.md` say a window before 1.148 and ahpw push the terminal rules.
`root-config.test.ts` no longer lists the five and has a case that pushes all five and reads them back undeclared.
`wire.test.ts` counts them among the keys VS Code dropped, and `UPSTREAM.md` ticks both boxes.
`pnpm exec tsc -p tsconfig.json --noEmit`, `root-config.test.ts` (41 tests) and `wire.test.ts` (17 tests) pass.
