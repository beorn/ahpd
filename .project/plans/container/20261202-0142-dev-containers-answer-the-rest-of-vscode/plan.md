---
title: Dev Containers answer the rest of VS Code
domain: container
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/container/20261201-2129-a-fake-cli-waits-out-a-pending-lock/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/dev-containers-answer-the-rest-of-vscode.md
  - "[code://packages/sdk/src/host/handshake.ts#L660-L668](../../../../packages/sdk/src/host/handshake.ts#L660-L668) - the host says `vscode.devContainers` and `vscode.devContainerEnvironments` only"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L1481-L1491](../../../../packages/sdk/src/host/vscodemethods.ts#L1481-L1491) - `connect`, which reads no `requireRunning` and no `engine`"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L728-L739](../../../../packages/sdk/src/host/vscodemethods.ts#L728-L739) - the sink: relay data, `userState`, `sandboxSupport`, output"
  - "[code://packages/sdk/src/types/containers.ts#L198-L290](../../../../packages/sdk/src/types/containers.ts#L198-L290) - `ContainerSink` and `ContainerPort`"
  - "[code://packages/sdk/src/host/gate.ts#L145-L159](../../../../packages/sdk/src/host/gate.ts#L145-L159) - the grant of each `vscode/devContainers/*` method"
  - "[code://packages/computer/src/devcontainer.ts#L48](../../../../packages/computer/src/devcontainer.ts#L48) - `ahpd.devcontainer.folder`, the label ahpd finds its own folder containers by"
  - "[code://packages/computer/src/devcontainer.ts#L253-L261](../../../../packages/computer/src/devcontainer.ts#L253-L261) - `devcontainer.local_folder`, which ahpd's own containers do not carry"
  - "[code://packages/computer/src/devcontainer.ts#L1375-L1555](../../../../packages/computer/src/devcontainer.ts#L1375-L1555) - ahpd's `connect`, step by step"
  - "[code://packages/computer/src/plugin.ts#L633-L650](../../../../packages/computer/src/plugin.ts#L633-L650) - `folderFor`: `devcontainer.folders` and the users-directory rule"
  - "[code://.project/decisions/dev-containers-need-allowed-folders-on-a-host-with-users.md](../../../decisions/dev-containers-need-allowed-folders-on-a-host-with-users.md) - the users-directory rule"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostExtensionProtocol.ts#L50-L116 - the methods, `requireRunning`, `engine`, and the `connectFailure` stages
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerAgentHostService.ts#L1373-L1412 - `listFolderContainers` and its filter
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerAgentHostService.ts#L366-L594 - where VS Code's host sets each connect stage
---

## Goal

ahpd serves the parts of VS Code's Dev Container surface it lacks.
They are the folder containers a window can reconnect to, the engines, and the stage a failed connect stopped at.
Each answers in VS Code's names and shapes.
A check by hand runs the 1.148 `create_dev_container` handoff against an ahpd host.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "listFolderContainers|getEngines|connectFailure|wslc" packages/*/src` - nothing.
- VS Code `devContainerAgentHostService.ts` `_setConnectStage` - the points each stage is set at.

### Runtime path

```
window -> vscode/devContainers/listFolderContainers -> [new] computer plugin: ahpd's own by its label, hand-made by the CLI's two labels -> [{folder, running, engine}]
window -> vscode/devContainers/getEngines -> [new] {available: ['docker'], existing?}
window -> connect {requireRunning, engine} -> launcher -> [new] stage kept per connection -> failure -> vscode/devContainers/connectFailure
```

### Gaps

- No folder container listing, no engine answer, no failure stage.
- `connect` ignores `requireRunning`, so a window's reconnect can make a container.

## Answers

| What | Source | Task |
| --- | --- | --- |
| ahpd serves `listFolderContainers` and honours `requireRunning` on `connect` | the brief's change | 01 |
| The listing holds ahpd's own containers, by `ahpd.devcontainer.folder`, and hand-made ones, by `devcontainer.local_folder` and `devcontainer.config_file` | Softov, 2026-12-01: "Both kinds" | 01 |
| The users-directory rule and `devcontainer.folders` apply to the listing as they apply to `connect` | the brief's change | 01 |
| ahpd serves `getEngines`, and answers Docker only | the brief's change | 02 |
| ahpd sends `connectFailure` with the stage where its connect fails | the brief's change | 03 |
| A check by hand runs the 1.148 handoff, as a file in `.project/pending/` | the brief's change | 04 |
| The capabilities are `vscode.devContainerFolderContainers` and `vscode.devContainerEngines`, said under `containersReady` | (defaulted: VS Code's keys, beside the two the host says) | 01, 02 |
| An item is `{folder, running, engine: 'docker'}`, `folder` a `file://` URI, one per folder, a running container first | (defaulted: VS Code L1379-L1393) | 01 |
| The listing has a lookup timeout, and a slow Docker answers an error | (defaulted: VS Code `DevContainerFolderContainersLookupTimeoutMs`) | 01 |
| `requireRunning` refuses a stopped or missing container and never makes or starts one | (defaulted: VS Code passes `--expect-existing-container`, L431) | 01 |
| `getEngines` answers `{available: ['docker']}`, with `existing: 'docker'` when the folder or environment has a container | (defaulted: VS Code's result shape) | 02 |
| `engine: 'wslc'` on a connect is refused | (defaulted: this host runs no WSLc) | 02 |
| `listFolderContainers` needs `container:connect` | Softov, 2026-12-01: "container:connect (Recommended)" | 01 |
| `getEngines` needs no grant, as `isDockerAvailable` | (defaulted: [code://packages/sdk/src/host/gate.ts#L289](../../../../packages/sdk/src/host/gate.ts#L289)) | 02 |
| The stages map to ahpd's steps as task 03 lists; `connect` and `timeout` are never sent, since ahpd's relay waits for no registration | (defaulted: VS Code's stage points against [code://packages/computer/src/devcontainer.ts#L1375-L1555](../../../../packages/computer/src/devcontainer.ts#L1375-L1555)) | 03 |

## Proposed architecture

- **Data flow** - the sdk serves the three methods through the `containers` port; the computer plugin lists, answers engines and keeps each connect's stage.
- **Event flow** - a failed connect calls the sink's new `connectFailure` before the error goes back.
- **Layer responsibilities** - sdk: the methods, the capabilities, the grants and the sink; computer: the listing, the engines and the stages.
- **Source-of-truth files** - [`code://packages/sdk/src/types/containers.ts`](../../../../packages/sdk/src/types/containers.ts), [`code://packages/computer/src/devcontainer.ts`](../../../../packages/computer/src/devcontainer.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Folder containers are listed](task-01-folder-containers-are-listed.md) | done | container/20261201-2129 |
| [02 - The engines are said](task-02-the-engines-are-said.md) | done | - |
| [03 - A failed connect names its stage](task-03-a-failed-connect-names-its-stage.md) | done | - |
| [04 - The handoff is checked by hand](task-04-the-handoff-is-checked-by-hand.md) | done | 01, 02, 03 |

## Risks and tradeoffs

- The listing shows clients a container someone made by hand on the host - it lists only folders the host would let a `connect` use.

## Resume state

- **Done so far:** [task-01-folder-containers-are-listed.md](task-01-folder-containers-are-listed.md), [task-02-the-engines-are-said.md](task-02-the-engines-are-said.md), [task-03-a-failed-connect-names-its-stage.md](task-03-a-failed-connect-names-its-stage.md) and [task-04-the-handoff-is-checked-by-hand.md](task-04-the-handoff-is-checked-by-hand.md).
- **Next action:** Softov runs [the pending check](../../../pending/devcontainer-1-148-checks.md) against a 1.148 window; its result is recorded here, and the plan stays `active` until then.
- **Open questions:** none.
- **Watch out for:** [a-dev-container-environment-is-a-computer](../20261202-0142-a-dev-container-environment-is-a-computer/plan.md) and [a-dev-containers-user-state-is-layout-2](../20261202-0142-a-dev-containers-user-state-is-layout-2/plan.md) edit the same launcher. The hand check needs a window that reaches ahpd as a Tunnel or SSH entry, as [container/02](../02-vscode-offers-our-dev-container/plan.md) task 01 does.

## Final verification checklist

- [ ] A test: the listing holds an ahpd container and a hand-made one, and leaves out a folder `devcontainer.folders` does not name.
- [ ] A test: `requireRunning` on a stopped container is refused, and nothing is started.
- [ ] A test: `getEngines` answers Docker, with `existing` for a folder that has a container.
- [ ] A test: a connect that fails at `up` sends `connectFailure` with `up`.
- [ ] The pending file is written, and its run is recorded.
- [ ] `pnpm typecheck`, `pnpm boundary`, and the sdk and computer suites, one at a time.
