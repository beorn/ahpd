---
title: The script moves to layout 2
status: todo
depends: []
layer: "computer"
refs:
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/devContainerState.ts - the script to port
  - "[code://packages/computer/src/userstate.ts](../../../../packages/computer/src/userstate.ts) - the layout 1 port"
  - "[code://packages/computer/test/userstate.test.ts](../../../../packages/computer/test/userstate.test.ts) - its tests"
---

## Objective

`userstate.ts` writes VS Code's layout 2, and moves a volume of layout 1, or of both layouts, as VS Code's script does.

## Files

- `UPDATE: packages/computer/src/userstate.ts` - the layout 2 script, its constants and its link steps, with the commit it was read at.
- `UPDATE: packages/computer/src/devcontainer.ts:1069` - `linkUserState` passes what the new script needs.
- `UPDATE: packages/computer/test/userstate.test.ts` - a new volume, a layout 1 volume, a volume of both, and a running container.
- `UPDATE: .project/pending/devcontainer-checks.md` - a step that links a volume a 1.148 window made.

## Steps

1. Diff VS Code's `devContainerState.ts` between `ddbdd50a9ed1` and `9f04a0193e28`, and list each change.
2. Port each change into `userstate.ts`, and keep VS Code's names, paths and progress tokens.
3. Set `STATE_LAYOUT_VERSION` to `'2'`, and name `9f04a0193e28` in the file's comment.
4. Keep the per-user folder `/vscode-state/<uid>/`, root-owned with mode 750, under `.vscode-state` with mode 711.
5. Keep `migrate_state` whole, so a volume of both layouts moves as VS Code moves it.
6. Write `/.vscode-state-connected` in a linked container, as VS Code does.
7. Add the pending step, and stop and ask Softov when a real volume reads differently from the tests.

## Validation

- `packages/computer/test/userstate.test.ts`: the four volumes, each checked against the folders, owners and modes VS Code's script gives.
- `pnpm --filter @ahpd/computer test`, green.

## Resume

