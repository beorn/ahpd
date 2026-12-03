---
title: A removed environment closes its record
status: done
depends: [task-01-an-environment-is-recorded-as-a-computer.md]
layer: "computer"
refs:
  - "[code://packages/computer/src/devcontainer.ts#L1637-L1655](../../../../packages/computer/src/devcontainer.ts#L1637-L1655) - the launcher's `removeEnvironment`: the owner check, the relays closed, then Docker"
  - "[code://packages/computer/src/plugin.ts#L1422-L1432](../../../../packages/computer/src/plugin.ts#L1422-L1432) - `made.remove`, which closes the stretch and forgets the entry"
  - "[code://packages/computer/src/plugin.ts#L2620-L2654](../../../../packages/computer/src/plugin.ts#L2620-L2654) - the folder `stop` and `remove`, which go through `made`"
---

## Objective

`vscode/devContainers/removeEnvironment` closes the environment's stretch and forgets its `computers.json` entry, as a folder's dev container does.

## Files

- `UPDATE: packages/computer/src/plugin.ts:2594-2654` - wrap `removeEnvironment` in `registerContainers`.
- `UPDATE: packages/computer/src/plugin.ts:1422-1432` - close the stretch and forget the entry for an environment's machine too.
- `UPDATE: packages/computer/test/computer-devcontainer.test.ts` - the removal closes the stretch and the entry.

## Steps

1. Wrap `removeEnvironment` in `registerContainers`, queued by environment id.
2. Find the machine whose entry names the environment id.
3. Run the launcher's `removeEnvironment`, which checks the owner and removes containers and volumes.
4. Close the machine's stretch and forget its entry once the launcher returns.
5. Leave the stretch and the entry as they are when the launcher refuses.

## Validation

- Test in `packages/computer/test/computer-devcontainer.test.ts` that the listing drops a removed environment and its stretch closes.
- Test in the same file that the host refuses another owner's removal and keeps the entry.
- `pnpm --filter @ahpd/computer test`, green.

## Resume

- **Done so far:** `owners.ts` finds the machine an environment id names with `machineOfEnvironment`. `made.remove`'s closing and forgetting are the shared `forgetMachine`, which the `removeEnvironment` wrapper calls after the launcher acts. The wrapper is queued by environment id and claims the machine before the launcher runs, so a refusal keeps both the record and the owner's stretch.
- **Next action:** none for this task.
- **Open questions:** none.
- **Watch out for:** a refused removal throws from the launcher before `forgetMachine`, which is what leaves the record in place. The wrapper forgets only when the launcher answers `true`.

