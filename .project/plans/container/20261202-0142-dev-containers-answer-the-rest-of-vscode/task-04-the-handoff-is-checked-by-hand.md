---
title: The handoff is checked by hand
status: done
depends: [task-01-folder-containers-are-listed.md, task-02-the-engines-are-said.md, task-03-a-failed-connect-names-its-stage.md]
layer: "docs"
refs:
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/sessions/contrib/providers/remoteAgentHost/browser/createDevContainerTool.ts - the 1.148 `create_dev_container` tool
  - "[code://.project/plans/container/02-vscode-offers-our-dev-container/task-01-the-tunnel-route-tried-by-hand.md](../02-vscode-offers-our-dev-container/task-01-the-tunnel-route-tried-by-hand.md) - the Windows run this check goes with"
  - "[code://.project/pending/devcontainer-checks.md](../../../pending/devcontainer-checks.md) - the existing dev container checks, the shape this copies"
---

## Objective

A pending file holds the hand check of the 1.148 handoff, the folder listing and a failed connect, against an ahpd host.

## Files

- `CREATE: .project/pending/devcontainer-1-148-checks.md` - the steps, each with its pass and its fail.
- `UPDATE: docs/plugins/CONTAINERS.md` - the three methods in the method table, and the stages ahpd sends.

## Steps

1. Write the pending file's steps for a 1.148 window that reaches ahpd as a Tunnel entry.
2. Make one step ask a session's agent to hand off to a dev container, with `chat.agentHost.devContainer.handoff.enabled` on.
3. Pass that step when the ahpd host makes the environment and a session starts in it within 30 seconds.
4. Make one step reconnect to a folder's running container from the picker, and check that ahpd made nothing.
5. Make one step break a folder's `devcontainer.json` and check the window's failure text.
6. Say in each step to stop and ask Softov when the window does something the plan did not expect.
7. Add the three methods and the stages to the method table in `CONTAINERS.md`.

## Validation

- The pending file exists, and each step has a pass and a fail.
- Record the run in the plan's *Resume state* once Softov runs it.

## Resume

