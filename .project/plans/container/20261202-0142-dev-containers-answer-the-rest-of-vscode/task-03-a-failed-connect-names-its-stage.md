---
title: A failed connect names its stage
status: done
depends: []
layer: "sdk, computer"
refs:
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerAgentHostService.ts#L366-L594 - VS Code's stage points and the notice on failure
  - "[code://packages/computer/src/devcontainer.ts#L1375-L1555](../../../../packages/computer/src/devcontainer.ts#L1375-L1555) - ahpd's folder `connect`"
  - "[code://packages/computer/src/devcontainer.ts#L1566-L1610](../../../../packages/computer/src/devcontainer.ts#L1566-L1610) - ahpd's `connectEnvironment`"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L728-L739](../../../../packages/sdk/src/host/vscodemethods.ts#L728-L739) - the sink, where the notice is sent"
---

## Objective

A connect that fails sends `vscode/devContainers/connectFailure {connectionId, stage}` with the stage it was in.

## Files

- `UPDATE: packages/sdk/src/types/containers.ts` - `connectFailure?(stage)` on `ContainerSink`, and the stage type.
- `UPDATE: packages/sdk/src/host/vscodemethods.ts:728-739` - send the notice from the sink.
- `UPDATE: packages/computer/src/devcontainer.ts` - keep the stage per connection, and call the sink on failure.
- `UPDATE: packages/computer/src/environments.ts` - mark the environment's `prepare`, `mount`, `up`, `link` and `userCommands` steps.
- `UPDATE: packages/computer/test/devcontainer.test.ts` - one failing case per stage ahpd sends.

## Steps

1. Set `readConfig` before the definition check, `read-configuration` and the sandbox override.
2. Set `mount` before the user state mount, and `up` before `docker start` of an adopted container and before `up`.
3. Set `link` before `linkUserState`, and `userCommands` before `runUserCommands`.
4. Set `agentHostStart` before `inspectSandbox` and `startHost`.
5. Set `prepare` before an environment's preparation, and again after its `up`, as VS Code does.
6. Send no `connect` and no `timeout` stage, since ahpd waits for no registration.
7. Send the notice once, before the error goes back, and never for a cancelled connect.

## Validation

- `packages/computer/test/devcontainer.test.ts`: a fake CLI that fails at each step gives that step's stage, for a folder and for an environment.
- `pnpm --filter @ahpd/computer test` and `pnpm --filter @ahpd/sdk test`, green.

## Resume

