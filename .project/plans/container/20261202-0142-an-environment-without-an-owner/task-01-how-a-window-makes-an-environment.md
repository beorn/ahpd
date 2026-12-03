---
title: How a window makes an environment on an AHP server is known
status: todo
depends: []
layer: "research"
refs:
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/devContainerEnvironments.ts#L30-L142 - the window's list of environments and its ids
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/sessions/contrib/providers/remoteAgentHost/browser/createDevContainerTool.ts - the 1.148 handoff tool, which makes an environment on the calling session's host
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/devContainerSource.ts#L28-L33 - which entries are a Dev Container source
  - "[code://packages/sdk/src/host/vscodemethods.ts#L1500-L1533](../../../../packages/sdk/src/host/vscodemethods.ts#L1500-L1533) - `connectEnvironment` as ahpd serves it"
---

## Objective

The plan records how a VS Code window creates an environment on a remote AHP server, and Softov has answered how ahpd fits it.

## Files

- `CREATE: .project/research/how-vscode-makes-an-environment.md` - the findings, with links at `9f04a0193e28` or a newer named commit.
- `UPDATE: .project/plans/container/20261202-0142-an-environment-without-an-owner/plan.md` - the findings in *Reconnaissance*, and Softov's answers in *Answers*.

## Steps

1. Read the window code that offers New Dev Container, from the picker to `connectEnvironment`.
2. Record which entry types may make an environment on a remote server, and which server the window asks.
3. Record where the image, the name and the `environmentId` come from, and what the window keeps per device.
4. Read the handoff tool `create_dev_container`, and record which host it calls and with which fields.
5. Record whether a second window or device finds an environment the first one made, and how.
6. Run the flow by hand against an ahpd host where an entry type allows it, and record each request.
7. Write the findings in the research note, one fact per line with its link.
8. Stop, and ask Softov how ahpd fits a window's creation, and whether the setting's shape still fits.
9. Record each answer as a row in the plan's *Answers*, and set the plan to `planned`.

## Validation

- The research note exists, and every fact in it has a link.
- Softov's answers are rows in the plan's *Answers*, with the date.

## Resume

