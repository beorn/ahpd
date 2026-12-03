---
title: Folder containers are listed, and a reconnect never makes one
status: done
depends: []
layer: "sdk, computer"
refs:
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerAgentHostService.ts#L1373-L1412 - VS Code's listing, its filter and its merge
  - "[code://packages/computer/src/plugin.ts#L633-L650](../../../../packages/computer/src/plugin.ts#L633-L650) - `folderFor`, the rule the listing applies"
  - "[code://packages/computer/src/devcontainer.ts#L253-L261](../../../../packages/computer/src/devcontainer.ts#L253-L261) - `LOCAL_FOLDER`"
---

## Objective

`vscode/devContainers/listFolderContainers` answers the folders that have a container, ahpd's own and hand-made ones, and `connect` with `requireRunning` never makes or starts one.

## Files

- `UPDATE: packages/sdk/src/types/containers.ts` - `listFolderContainers?()` on `ContainerPort`, and `requireRunning` and `engine` on `ContainerConnect`.
- `UPDATE: packages/sdk/src/host/vscodemethods.ts` - serve `vscode/devContainers/listFolderContainers`, and read `requireRunning` and `engine` in `containerAsk`.
- `UPDATE: packages/sdk/src/host/gate.ts:145-159` - `listFolderContainers` needs `container:connect`.
- `UPDATE: packages/sdk/src/host/handshake.ts:660-668` - `vscode.devContainerFolderContainers` under `containersReady`.
- `UPDATE: packages/computer/src/devcontainer.ts` - the listing, by both label sets, with a lookup timeout; `requireRunning` in `connect`.
- `UPDATE: packages/computer/src/plugin.ts` - pass the listing through `folderFor`.
- `UPDATE: packages/computer/test/devcontainer.test.ts` - the listing and `requireRunning`.
- `UPDATE: packages/sdk/test/host-handshake.test.ts` - the capability.

## Steps

1. Add `'vscode/devContainers/listFolderContainers': 'container:connect'` to `NEEDS`.
2. List the containers that carry `ahpd.devcontainer.folder`, and those that carry both `devcontainer.local_folder` and `devcontainer.config_file`.
3. Give up on the listing after VS Code's lookup timeout, and answer an error.
4. Drop each folder that `folderFor` refuses.
5. Answer one item per folder as a `file://` URI, `running`, and `engine: 'docker'`, a running container first.
6. Refuse a `connect` with `requireRunning` when the folder has no running container, in VS Code's words.
7. Start no container and run no `up` for such a connect.
8. Say `vscode.devContainerFolderContainers` beside `vscode.devContainers`.

## Validation

- Test in `packages/computer/test/devcontainer.test.ts` that the listing holds an ahpd container and a hand-made one.
- Test in the same file that it leaves out a folder outside `devcontainer.folders`.
- Test in the same file that a host with users and no list answers none.
- Test in the same file that `requireRunning` on a stopped container fails, with no `start` and no `up`.
- `pnpm --filter @ahpd/computer test` and `pnpm --filter @ahpd/sdk test`, green.

## Resume

