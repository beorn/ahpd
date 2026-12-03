---
title: The root declares a sandbox profile
status: done
depends: []
layer: "computer"
refs:
  - "[code://packages/computer/src/sandbox.ts#L37-L100](../../../../packages/computer/src/sandbox.ts#L37-L100) - `SANDBOX_PROPERTY` and `sandboxConfiguration`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sandboxConfigSchema.ts#L203-L238 - the `sandboxProfile` property
---

## Objective

The root schema that the computer plugin declares holds `sandboxProfile {id, name, sandbox}`, so a window shows its profile picker.

## Files

- `UPDATE: packages/computer/src/sandbox.ts:94-100` - add `sandboxProfile` to `sandboxConfiguration`, beside `sandbox`.
- `UPDATE: packages/sdk/src/types/sandbox.ts:14` - `SANDBOX_PROFILE_KEY` and the profile's type, beside `SANDBOX_ROOT_KEY`.
- `UPDATE: packages/computer/test/sandbox.test.ts` - the declared schema.

## Steps

1. Add `SANDBOX_PROFILE_KEY = 'sandboxProfile'` and a `SandboxProfile` type to `types/sandbox.ts`.
2. Declare `sandboxProfile` as an object with `id` and `name` strings and `sandbox` typed by `SANDBOX_PROPERTY`.
3. Require no property, so `{}` is a valid value.
4. Put it in the same settings group as `sandbox`, with VS Code's title.

## Validation

- `packages/computer/test/sandbox.test.ts`: the configuration declares both keys, and `{}` validates.
- `pnpm --filter @ahpd/computer test`, green.

## Resume

Done on 2026-12-02. The computer test file the plan names does not exist; the declared schema is tested in `packages/computer/test/computer-sandbox.test.ts`, which was updated instead.
