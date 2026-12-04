---
title: A dev container's user state is layout 2 - implemented
date: 2026-12-02
refs:
  - git://dc08e6c5a24a93098f4a35d2da1b23b8b99cfb46
  - "[code://packages/computer/src/userstate.ts](../../../../packages/computer/src/userstate.ts)"
  - "[code://packages/sdk/src/types/containers.ts](../../../../packages/sdk/src/types/containers.ts)"
---

The script that links a dev container's user state to its volume is now VS Code's layout 2.
The `vscode/devContainers/userState` notice carries layout 2's fields and VS Code's skip reasons.

## What was built

- [`code://packages/computer/src/userstate.ts`](../../../../packages/computer/src/userstate.ts) - the layout 2 script, a port of VS Code's `devContainerState.ts` at `9f04a0193e28`. It checks the script user, root's capabilities, a read-only root file system, the owners and the home folder. It moves a layout 1 volume with `migrate_state`.
- The same file - the output parser, which matches VS Code's `parseLinkDevContainerStateOutput`.
- [`code://packages/sdk/src/types/containers.ts`](../../../../packages/sdk/src/types/containers.ts) - the notice type, with the folder counts, user, capabilities, owners and `outcome: 'skipped'` with VS Code's reason names.
- [`code://packages/computer/test/userstate.test.ts`](../../../../packages/computer/test/userstate.test.ts) - runs the script against a new volume, a layout 1 volume, a volume of both and a running container.

## Verified

- Review generated both scripts with the same inputs. They are identical line for line, except the folders kept, which are ahpd's agents' (`.config/ahpd`, `.claude`, `.pi`, `.config/cofold`).
- The parser matches VS Code's on every progress line and skip outcome the review fed both.
- `pnpm typecheck`, `pnpm boundary`, and the computer and sdk suites pass.
- The check with a real 1.148 volume is open, in [`.project/pending/devcontainer-checks.md`](../../../pending/devcontainer-checks.md).

## Departures from the plan

- The kept folders are ahpd's agents' folders, not VS Code's server folders.

## Left for later

- The container flags on the notice type are not filled - see [deferred.md](deferred.md).
