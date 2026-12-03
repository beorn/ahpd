---
title: The profile lays over the root sandbox
status: done
depends: [task-01-the-root-declares-a-sandbox-profile.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/sandbox.ts#L117-L125](../../../../packages/sdk/src/sandbox.ts#L117-L125) - `sessionSandboxConfig`"
  - "[code://packages/sdk/src/host/sandbox.ts#L258-L263](../../../../packages/sdk/src/host/sandbox.ts#L258-L263) - a chat's reader"
  - "[code://packages/sdk/src/host/machines.ts#L567-L572](../../../../packages/sdk/src/host/machines.ts#L567-L572) - a new session's reader"
  - "[code://packages/sdk/src/host/actions.ts#L513-L516](../../../../packages/sdk/src/host/actions.ts#L513-L516) - the root change"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sandboxConfigSchema.ts#L203-L238 - `getSandboxProfileAssignment` and `resolveRootSandboxConfig`
---

## Objective

Every reader of the root sandbox reads it with the profile laid over it, and a changed profile applies to every running chat at once.

## Files

- `UPDATE: packages/sdk/src/sandbox.ts:117-125` - add `rootSandboxConfig(rootConfig)`, a port of `resolveRootSandboxConfig`.
- `UPDATE: packages/sdk/src/host/sandbox.ts:258-263` - read the merged value.
- `UPDATE: packages/sdk/src/host/machines.ts:567-572` - read the merged value.
- `UPDATE: packages/sdk/src/host/actions.ts:513-516` - call `rootChanged` when a push names `sandboxProfile` too.
- `UPDATE: packages/sdk/test/sandbox.test.ts` - the merge, the clear and an invalid profile.
- `UPDATE: packages/sdk/test/host-sandbox.test.ts` - a push applies to running chats, and the grant.

## Steps

1. Port `getSandboxProfileAssignment`: a value with no `id`, no `name` or no `sandbox` is no profile.
2. Port `resolveRootSandboxConfig` as `rootSandboxConfig`: `{...sandbox, ...profile.sandbox}`.
3. Replace each read of `ctx.rootConfig[SANDBOX_ROOT_KEY]` with `rootSandboxConfig(ctx.rootConfig)`.
4. Call `ctx.sandbox.rootChanged()` when a push names `sandboxProfile`.
5. Leave the gate as it is, and test that it refuses a push without `config:change`.

## Validation

- `packages/sdk/test/sandbox.test.ts`: a profile overrides its keys; `{}` and a profile with no `name` give the root alone.
- Test in `packages/sdk/test/host-sandbox.test.ts` that a push applies every running chat's sandbox.
- Test in the same file that the gate refuses a member without `config:change`.
- `pnpm --filter @ahpd/sdk test`, green.

## Resume

Done on 2026-12-02. `rootSandboxConfig` and `getSandboxProfileAssignment` are exported from `packages/sdk/src/sandbox.ts`. Both host readers call the merge, and `host/actions.ts` calls `rootChanged` for `sandboxProfile`. The gate was left as it is. `packages/sdk/test/host-sandbox.test.ts` tests the push and the clear. It also tests the merged value read for a new session's machine, and a member refused without `config:change`.
