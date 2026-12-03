---
title: The capture redacts forwarding
status: todo
depends: [task-01-the-host-serves-client-forwarding.md]
layer: "server"
refs:
  - "[code://packages/server/src/wire.ts#L88-L130](../../../../packages/server/src/wire.ts#L88-L130) - the replacer, which redacts `channel/frame`, `tcp/data`, the `authenticate` token and the shell authentication answer"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/ahpJsonlLogger.ts#L463-L475 - what VS Code's traffic log redacts
---

## Objective

The traffic capture holds no forwarded credential, Git configuration or agent data.

## Files

- `UPDATE: packages/server/src/wire.ts:88-130` - redact the forwarding fields in the replacer.
- `UPDATE: packages/server/test/wire.test.ts` - one case per redacted field.

## Steps

1. Redact the `data` of `vscode/forwarding/data`, in both directions.
2. Redact the `input` of a `vscode/forwarding/gitCredential` request.
3. Redact the `gitCredential` field of its result.
4. Redact the `gitGlobalConfig` field of a `vscode/forwarding/gitConfig` result.
5. Keep the method, the connection number and the operation, so a reader sees what happened.

## Validation

- `packages/server/test/wire.test.ts`: each of the four fields reads as redacted, and the method and operation stay.
- `pnpm --filter @ahpd/server test`, green.

## Resume

