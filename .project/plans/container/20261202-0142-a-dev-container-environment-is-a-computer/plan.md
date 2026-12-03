---
title: A Dev Container environment is a computer
domain: container
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/container/20261201-2129-a-fake-cli-waits-out-a-pending-lock/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-dev-container-environment-is-a-computer.md
  - "[code://.project/plans/container/20261121-2250-a-dev-container-starts-from-an-image/implemented.md#L36-L40](../20261121-2250-a-dev-container-starts-from-an-image/implemented.md#L36-L40) - *Left for later*: an environment is not a machine of the computer runtime"
  - "[code://packages/computer/src/environments.ts#L47-L68](../../../../packages/computer/src/environments.ts#L47-L68) - VS Code's labels, and `ahpd.environment.owner`"
  - "[code://packages/computer/src/environments.ts#L146-L148](../../../../packages/computer/src/environments.ts#L146-L148) - `environmentIdLabels`: an environment's `up` passes only VS Code's id labels, never `ahpd.computer=1`"
  - "[code://packages/computer/src/environments.ts#L184-L223](../../../../packages/computer/src/environments.ts#L184-L223) - another owner is refused; a volume with no owner is removed only by `root:`"
  - "[code://packages/computer/src/environments.ts#L569-L600](../../../../packages/computer/src/environments.ts#L569-L600) - `removeEnvironment`: containers, workspace and state volumes, and the cached config"
  - "[code://packages/computer/src/devcontainer.ts#L1566-L1655](../../../../packages/computer/src/devcontainer.ts#L1566-L1655) - the launcher's `connectEnvironment` and `removeEnvironment`, outside the computer runtime"
  - "[code://packages/computer/src/plugin.ts#L2569-L2574](../../../../packages/computer/src/plugin.ts#L2569-L2574) - `onAdopted`: a container with no label of ours is a computer through its record"
  - "[code://packages/computer/src/plugin.ts#L2594-L2654](../../../../packages/computer/src/plugin.ts#L2594-L2654) - `registerContainers`: the folder `connect`, `stop` and `remove` are wrapped, the environment methods are not"
  - "[code://packages/computer/src/plugin.ts#L1422-L1432](../../../../packages/computer/src/plugin.ts#L1422-L1432) - `made.remove`, which closes the stretch and forgets the record"
  - "[code://packages/computer/src/owners.ts#L28-L35](../../../../packages/computer/src/owners.ts#L28-L35) - a machine with no entry is charged to the host"
  - "[code://packages/computer/src/owners.ts#L269-L300](../../../../packages/computer/src/owners.ts#L269-L300) - `adoptedOf` and `claimAdopted`, the record this reuses"
  - "[code://packages/computer/src/provider.ts#L586-L594](../../../../packages/computer/src/provider.ts#L586-L594) - `x-ahpd/computers/remove`, a `computer://` delete"
  - "[code://.project/decisions/a-dev-container-owner-is-kept-beside-the-config.md](../../../decisions/a-dev-container-owner-is-kept-beside-the-config.md) - why a CLI-made machine keeps its owner in `computers.json`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/devContainerEnvironments.ts#L30 - the window keeps the list of environments per device
---

## Goal

An environment that `vscode/devContainers/connectEnvironment` makes is a computer.
It is listed in `computer://`, ahpw shows it, a session can name it, and its up time is metered.
Every client of the host then sees the same environments, which VS Code's own host does not give.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "id-label|ahpd.computer" packages/computer/src/environments.ts` - only VS Code's two id labels reach `up`.
- `rg "connectEnvironment|removeEnvironment" packages/computer/src/plugin.ts` - nothing; `...launcher` passes them unwrapped.
- `rg "computer://" /github/ahpw/src` - ahpw already lists computers, in `src/resources/computers/machines.ts`.

### Runtime path

```
vscode/devContainers/connectEnvironment -> [new] plugin wrapper -> launcher.connectEnvironment -> up with VS Code's id labels
  -> [new] record in computers.json (adopted, environment id, owner) -> open stretch -> computer://<id>
removeEnvironment | computer:// delete -> [new] made.remove of the environment -> containers and volumes removed -> stretch closed, record forgotten
```

### Gaps

- An environment's container carries no label a listing finds, and has no record.
- A removal acts on Docker alone, so no stretch and no record close.
- A `computer://` delete of such a container would remove the container and leave its volumes.

## Answers

| What | Source | Task |
| --- | --- | --- |
| An environment that `connectEnvironment` makes is registered in the computer runtime | Softov, 2026-11-30, in the brief | 01 |
| It is listed in `computer://`, shown in ahpw, nameable by a session, and metered | Softov, 2026-11-30, in the brief | 01 |
| VS Code's `environmentId` and labels stay as they are | Softov, 2026-11-30, in the brief | 01 |
| `removeEnvironment` closes the stretch and the `computers.json` entry, as a folder's dev container does | the brief's change | 02 |
| A delete through `computer://` removes the container and the workspace and state volumes, as `removeEnvironment` does | Softov, 2026-12-01: "Yes, as removeEnvironment" | 03 |
| An environment with no `ahpd.environment.owner` label has no owner here: it is charged to the host, and only `root:` removes it | Softov, 2026-12-01: "configurable, default host. optional 'person'"; this plan builds the default, and [an-environment-without-an-owner](../20261202-0142-an-environment-without-an-owner/plan.md) builds the setting | 01 |
| The record is an adopted entry in `computers.json`, with the environment id beside it | (defaulted: Docker labels are fixed, and an ahpd id label would make `up` miss a container VS Code made) | 01 |
| The owner is the volume's `ahpd.environment.owner` when it has one | [code://packages/computer/src/environments.ts#L184-L196](../../../../packages/computer/src/environments.ts#L184-L196) | 01 |
| The stretch opens at the connect, as a folder's `connect` opens it | [code://packages/computer/src/plugin.ts#L2600-L2612](../../../../packages/computer/src/plugin.ts#L2600-L2612) | 01 |
| The machine id is the Docker runtime's own spelling | (defaulted: `spellMachineId` is the one place an id is spelled) | 01 |
| The owner checks stay in `environments.ts` | [code://packages/computer/src/environments.ts#L184-L223](../../../../packages/computer/src/environments.ts#L184-L223) | 02, 03 |
| ahpw needs no change | (defaulted: ahpw draws the `computer://` listing it reads today) | - |

## Proposed architecture

- **Data flow** - the plugin wraps the launcher's two environment methods, as it wraps the folder ones. The connect claims a record and opens a stretch. Both removals take one environment removal.
- **State flow** - `computers.json` holds the environment's container as an adopted entry with its environment id and owner; the volumes keep VS Code's labels and ours.
- **Layer responsibilities** - computer: the wrapper, the record, the listing and the removal; sdk: none.
- **Source-of-truth files** - [`code://packages/computer/src/owners.ts`](../../../../packages/computer/src/owners.ts), [`code://packages/computer/src/plugin.ts`](../../../../packages/computer/src/plugin.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - An environment is recorded as a computer](task-01-an-environment-is-recorded-as-a-computer.md) | done | container/20261201-2129 |
| [02 - A removed environment closes its record](task-02-a-removed-environment-closes-its-record.md) | done | 01 |
| [03 - A delete removes the environment](task-03-a-delete-removes-the-environment.md) | done | 02 |
| [04 - The docs name environments](task-04-the-docs-name-environments.md) | done | 03 |

## Risks and tradeoffs

- A `computer://` delete loses the environment's workspace for good - the delete already needs `computer:delete`, and the docs say what it removes.
- The window keeps its own list per device, and still names an environment deleted elsewhere - its next connect gets the deleted error.

## Resume state

- **Done so far:** [task-01](task-01-an-environment-is-recorded-as-a-computer.md) - a connected environment's container is recorded as an adopted entry under the id Docker gave it, with its environment id and the owner its volume names, and its stretch opens at the connect. [task-02](task-02-a-removed-environment-closes-its-record.md) - `removeEnvironment` closes the stretch and forgets the record once the launcher acts, and keeps both when it refuses. [task-03](task-03-a-delete-removes-the-environment.md) - a `computer://` delete of an environment's machine takes the environment's own removal with the deleting principal as the owner, and forgets the record. [task-04](task-04-the-docs-name-environments.md) - `CONTAINERS.md`, `COMPUTERS.md` and the domain reference say that a connected environment is a computer, who it is charged to, and what a delete removes.
- **Next action:** none; all four tasks are done. The final verification checklist is the reviewer's, and the plan stays `active` until they close it.
- **Open questions:** none.
- **Watch out for:** the owner setting for an environment with no label is [container/20261202-0142-an-environment-without-an-owner](../20261202-0142-an-environment-without-an-owner/plan.md). This plan does not wait for it, and builds the host default. [dev-containers-answer-the-rest-of-vscode](../20261202-0142-dev-containers-answer-the-rest-of-vscode/plan.md) edits `registerContainers` too.

## Final verification checklist

- [ ] A test: a connected environment is listed in `computer://` with its owner, and its stretch is open.
- [ ] A test: `removeEnvironment` closes the stretch and forgets the record.
- [ ] A test: a `computer://` delete of an environment removes its containers and volumes, and refuses another owner.
- [ ] A test: an environment with no owner label is charged to the host.
- [ ] `pnpm typecheck`, `pnpm boundary`, and the computer suite.
