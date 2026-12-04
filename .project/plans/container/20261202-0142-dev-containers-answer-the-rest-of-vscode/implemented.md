---
title: Dev containers answer the rest of VS Code - implemented
date: 2026-12-02
refs:
  - git://2b5e23632e780cf2e8f432a84eebff2ef289d0d4
  - "[code://packages/computer/src/devcontainer.ts](../../../../packages/computer/src/devcontainer.ts)"
  - "[code://packages/sdk/src/host/vscodemethods.ts](../../../../packages/sdk/src/host/vscodemethods.ts)"
---

ahpd now serves the parts of VS Code's Dev Container surface it lacked.
A window can list the folder containers it may reconnect to, ask for the engines, and read the stage where a failed connect stopped.
Each answers in VS Code's names and shapes.

## What was built

- [`code://packages/sdk/src/types/containers.ts`](../../../../packages/sdk/src/types/containers.ts) - `listFolderContainers`, `engines` and `connectFailure` on the container port and sink, and the stage type.
- [`code://packages/sdk/src/host/vscodemethods.ts`](../../../../packages/sdk/src/host/vscodemethods.ts) - serves `vscode/devContainers/listFolderContainers` and `getEngines`, reads `requireRunning` and `engine`, and sends the failure notice.
- [`code://packages/sdk/src/host/gate.ts`](../../../../packages/sdk/src/host/gate.ts) - the listing needs `container:connect`, and `getEngines` needs no grant.
- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - the capabilities `vscode.devContainerFolderContainers` and `vscode.devContainerEngines`.
- [`code://packages/computer/src/devcontainer.ts`](../../../../packages/computer/src/devcontainer.ts) - the listing of ahpd and hand-made containers, `requireRunning`, the Docker-only engine answer, and the stage kept per connection.
- [`code://packages/computer/src/environments.ts`](../../../../packages/computer/src/environments.ts) - the stages of an environment's steps.
- [`code://packages/computer/src/plugin.ts`](../../../../packages/computer/src/plugin.ts) - passes the listing through `folderFor`.
- [`code://docs/plugins/CONTAINERS.md`](../../../../docs/plugins/CONTAINERS.md) - the three methods and the stages ahpd sends.
- [`code://.project/pending/devcontainer-1-148-checks.md`](../../../pending/devcontainer-1-148-checks.md) - the check by hand of the 1.148 handoff.

## Verified

- The tests are in `packages/computer/test/devcontainer.test.ts`, `packages/sdk/test/host-handshake.test.ts` and `packages/sdk/test/users-gate-tables.test.ts`.
- They cover the listing, `requireRunning`, the engine answers, the refusal of another engine, and a failing case per stage.
- The PR body states no counts.
- The check by hand has not been run.

## Departures from the plan

- None.

## Left for later

- The run of the 1.148 handoff check by hand - see [deferred.md](deferred.md).
