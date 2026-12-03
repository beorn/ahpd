---
title: The engines are said
status: todo
depends: []
layer: "sdk, computer"
refs:
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostExtensionProtocol.ts#L51-L80 - `getEngines`, its params and its result
  - "[code://packages/sdk/src/host/gate.ts#L281-L290](../../../../packages/sdk/src/host/gate.ts#L281-L290) - `UNGATED`, where `isDockerAvailable` is"
---

## Objective

`vscode/devContainers/getEngines` answers Docker, and a connect that names another engine is refused.

## Files

- `UPDATE: packages/sdk/src/types/containers.ts` - `engines?(ask)` on `ContainerPort`.
- `UPDATE: packages/sdk/src/host/vscodemethods.ts` - serve `vscode/devContainers/getEngines {workspaceFolder?, environmentId?}`.
- `UPDATE: packages/sdk/src/host/gate.ts:281-290` - add `getEngines` to `UNGATED`.
- `UPDATE: packages/sdk/src/host/handshake.ts:660-668` - `vscode.devContainerEngines` under `containersReady`.
- `UPDATE: packages/computer/src/devcontainer.ts` - the answer, and the refusal of an engine that is not `docker`.
- `UPDATE: packages/computer/test/devcontainer.test.ts` - the answer with and without a container, and the refusal.

## Steps

1. Answer `{available: ['docker']}` for an ask with neither field.
2. Add `existing: 'docker'` when the named folder or environment has a container.
3. Refuse `connect` and `connectEnvironment` with an `engine` other than `docker`, naming the engine.
4. Say `vscode.devContainerEngines` beside `vscode.devContainers`.

## Validation

- `packages/computer/test/devcontainer.test.ts`: the three answers, and `engine: 'wslc'` refused.
- `pnpm --filter @ahpd/computer test` and `pnpm --filter @ahpd/sdk test`, green.

## Resume

