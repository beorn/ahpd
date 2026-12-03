---
title: A dev container's user state is layout 2
domain: container
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/container/20261201-2129-a-fake-cli-waits-out-a-pending-lock/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/dev-containers-answer-the-rest-of-vscode.md, whose user state part this plan builds
  - "[code://packages/computer/src/userstate.ts#L14-L17](../../../../packages/computer/src/userstate.ts#L14-L17) - the script, read against VS Code `ddbdd50a9ed1`"
  - "[code://packages/computer/src/userstate.ts#L37-L38](../../../../packages/computer/src/userstate.ts#L37-L38) - `STATE_LAYOUT_VERSION = '1'`"
  - "[code://packages/computer/src/devcontainer.ts#L1069](../../../../packages/computer/src/devcontainer.ts#L1069) - `linkUserState`, which runs the script"
  - "[code://.project/plans/container/20261121-2250-a-dev-container-keeps-the-users-state/plan.md](../20261121-2250-a-dev-container-keeps-the-users-state/plan.md) - the plan that built layout 1"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerState.ts#L14-L38 - layout 2, its connected marker, its steps and its skip reasons
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerState.ts#L358-L437 - `migrate_state`: a volume with both layouts
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostExtensionProtocol.ts#L83-L116 - the `userState` fields
---

## Goal

ahpd's user state script moves to VS Code's layout 2.
A state volume that a 1.148 window made then reads the same on an ahpd host.
Each container user gets a state folder of their own, and a volume of layout 1 moves to it.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "notMoved|homeUntrusted|vscode-state-connected" packages/computer/src` - nothing of layout 2.

### Runtime path

```
connect -> mount the state volume -> up -> linkUserState: [new] layout 2 script as root -> /vscode-state/<uid>/ -> userState notices
```

### Gaps

- The script writes layout 1: all users' folders in one state folder.
- None of layout 2's skip reasons, its connected marker or its new notice fields is sent.

## Answers

| What | Source | Task |
| --- | --- | --- |
| ahpd's user state script moves to the version 2 layout | the brief's change | 01 |
| The script is a port of VS Code's at `9f04a0193e28`, as layout 1 was a port of `ddbdd50a9ed1` | (defaulted: [code://packages/computer/src/userstate.ts#L14-L17](../../../../packages/computer/src/userstate.ts#L14-L17)) | 01 |
| A volume holding both layouts is moved by the script's own `migrate_state`: each folder to its owner's, a copy where one exists, other users' folders closed while the container runs | (defaulted: VS Code `devContainerState.ts` L358-L437) | 01 |
| The `userState` notice carries layout 2's fields and skip reasons, in VS Code's names | (defaulted: VS Code `agentHostExtensionProtocol.ts` L83-L116) | 02 |

## Proposed architecture

- **Data flow** - `linkUserState` runs the new script; its progress lines become the notice's fields.
- **State flow** - the state volume holds `.vscode-state/<uid>/` per user and a `.layout` of `2`.
- **Layer responsibilities** - computer: the script and its progress parsing; sdk: the notice's type.
- **Source-of-truth files** - [`code://packages/computer/src/userstate.ts`](../../../../packages/computer/src/userstate.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The script moves to layout 2](task-01-the-script-moves-to-layout-2.md) | done | container/20261201-2129 |
| [02 - The notices carry the new fields](task-02-the-notices-carry-the-new-fields.md) | done | 01 |

## Risks and tradeoffs

- A wrong move loses a person's state - the script is VS Code's, ported line by line, and its tests cover each layout and both.
- The script runs as root in a container another user may be running - the port keeps every guard of VS Code's script.

## Resume state

- **Done so far:** tasks 01 and 02 are done. `packages/computer/src/userstate.ts` writes VS Code's layout 2. It adds the capability and read-only root checks, `migrate_state`, the connected marker and `.layout` of `2`, with `/vscode-state/<uid>/` root-owned at 750 under `.vscode-state` at 711. Its tests run the script against a new volume, a layout 1 volume, a volume of both, and a running container. A link notice now carries layout 2's fields and sends `skipped` with VS Code's reason name. `.project/pending/devcontainer-checks.md` has the check with a 1.148 volume.
- **Next action:** none for the builder. The reviewer runs the suites, then Softov runs the pending check with a 1.148 volume.
- **Open questions:** none.
- **Watch out for:** the tests fake `stat` and `chown`; the pending check on a real 1.148 volume is still open. The container flags are on the notice type, but nothing reads a container's `HostConfig` yet, so they are absent for now. VS Code keeps two copies of the script, in `vscode` and `vscode-remote-containers`; ahpd's is a third, so the port names `9f04a0193e28`.

## Final verification checklist

- [ ] A test: a volume of layout 1 moves to layout 2, and `.layout` reads `2`.
- [ ] A test: a volume of both layouts keeps a copy where the user already has a folder.
- [ ] A test: a skipped link sends its reason in the notice.
- [ ] By hand: a volume a 1.148 window made links on an ahpd host, as `.project/pending/devcontainer-checks.md` gains a step for it.
- [ ] `pnpm typecheck` and the computer suite.
