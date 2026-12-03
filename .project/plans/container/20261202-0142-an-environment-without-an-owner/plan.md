---
title: An environment without an owner
domain: container
status: draft
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/container/20261202-0142-a-dev-container-environment-is-a-computer/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-dev-container-environment-is-a-computer.md, whose ownership question this plan answers
  - "[code://packages/computer/src/environments.ts#L52-L59](../../../../packages/computer/src/environments.ts#L52-L59) - `ahpd.environment.owner`, written only when ahpd makes the volume"
  - "[code://packages/computer/src/environments.ts#L184-L223](../../../../packages/computer/src/environments.ts#L184-L223) - another owner is refused; a volume with no owner is removed only by `root:`"
  - "[code://packages/computer/src/owners.ts#L28-L35](../../../../packages/computer/src/owners.ts#L28-L35) - a machine with no owner in `computers.json` is charged to the host"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L1500-L1533](../../../../packages/sdk/src/host/vscodemethods.ts#L1500-L1533) - `connectEnvironment` and `removeEnvironment` as ahpd serves them"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/devContainerEnvironments.ts#L30-L142 - the window keeps the list per device and makes the id with `generateUuid()`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerEnvironments.ts#L20-L22 - the labels VS Code's host finds an environment by
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/REMOTE_AGENT_HOST_SESSIONS_PROVIDER.md#L245-L259 - folder discovery, environments and the handoff
---

## Goal

An environment whose volume has no `ahpd.environment.owner` label is owned as a setting says.
`host`, the default, charges it to the host, as [a-dev-container-environment-is-a-computer](../20261202-0142-a-dev-container-environment-is-a-computer/plan.md) builds it.
`person` gives it to the first person who connects to it.
The plan fits how a VS Code window creates an environment on a remote AHP server, which its first task finds out.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "ENVIRONMENT_OWNER_LABEL" packages/computer/src` - written by `prepareEnvironment` when it makes the volume, read by every later connect and removal.

### Runtime path

```
window: New Dev Container -> [unknown: task 01] -> vscode/devContainers/connectEnvironment on the AHP server
volume with no owner label -> [new] devcontainer.environmentOwner: host | person -> computers.json owner -> who pays, who removes
```

### Gaps

- How a window chooses the server, the image and the id when it creates an environment on a remote AHP server is not recorded.
- A volume with no owner label has no owner here, whatever the deployer wants.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The owner of an environment with no owner label is a setting: `host` (default) or `person`, the first person who connects | Softov, 2026-12-01: "configurable, default host. optional 'person'" | 02 |
| This is its own plan, refined when it is built | Softov, 2026-12-01: "we also this plan made separated so we can refine it when implementing" | 01 |
| The first task finds how a VS Code window creates an environment on an AHP server, and stops to ask Softov with the findings | Softov, 2026-12-01: "we need to figure out how vscode calls the environment creationg onto a ahp server. to fit creating from vscode windows onto ahpd." | 01 |
| The setting is a computer plugin option, `devcontainer.environmentOwner`, beside `devcontainer.folders` | (defaulted: the launcher's other options live there; task 01 may change it) | 02 |
| Under `person`, the owner is kept in `computers.json`, since the volume's labels are fixed | (defaulted: [the owner is kept beside the config](../../../decisions/a-dev-container-owner-is-kept-beside-the-config.md)) | 02 |

## Proposed architecture

- **Data flow** - a connect to an environment with no owner label reads the setting; under `person` it records the connecting principal as owner, once.
- **State flow** - `computers.json` holds the recorded owner; the volume label is never written after creation.
- **Layer responsibilities** - computer: the option, the record and the removal rule.
- **Source-of-truth files** - [`code://packages/computer/src/environments.ts`](../../../../packages/computer/src/environments.ts), [`code://packages/computer/src/owners.ts`](../../../../packages/computer/src/owners.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - How a window makes an environment is known](task-01-how-a-window-makes-an-environment.md) | todo | - |
| [02 - The owner of an unlabelled environment is set](task-02-an-unlabelled-environment-gets-its-owner.md) | todo | 01 |

## Risks and tradeoffs

- Under `person`, whoever connects first claims an environment another person made outside ahpd - the default stays `host`, and the docs say so.

## Resume state

- **Done so far:** nothing.
- **Next action:** [task-01-how-a-window-makes-an-environment.md](task-01-how-a-window-makes-an-environment.md); it ends by asking Softov, and the plan moves to `planned` with the answers.
- **Open questions:**
  1. Task 01 may change the setting's name, its place, or the removal rule under `person` - proposed: ask Softov with the findings before task 02.
- **Watch out for:** [a-dev-container-environment-is-a-computer](../20261202-0142-a-dev-container-environment-is-a-computer/plan.md) builds the `host` behaviour and does not wait for this plan.

## Final verification checklist

- [ ] Task 01's findings are recorded, and Softov's answers are rows in *Answers*.
- [ ] A test: under `host`, an unlabelled environment has no owner; under `person`, the first connecting principal is its owner and a second one is refused.
- [ ] `pnpm typecheck` and the computer suite.
