---
title: A delete removes the environment
status: done
depends: [task-02-a-removed-environment-closes-its-record.md]
layer: "computer"
refs:
  - "[code://packages/computer/src/provider.ts#L586-L594](../../../../packages/computer/src/provider.ts#L586-L594) - `x-ahpd/computers/remove`, which needs `computer:delete`"
  - "[code://packages/computer/src/environments.ts#L569-L600](../../../../packages/computer/src/environments.ts#L569-L600) - `removeEnvironment`, the removal a delete takes"
---

## Objective

A `computer://` delete of an environment's machine removes its containers and its workspace and state volumes, as `removeEnvironment` does.

## Files

- `UPDATE: packages/computer/src/plugin.ts:1422-1432` - `made.remove` of a machine whose entry names an environment takes the environment's removal.
- `UPDATE: packages/computer/src/devcontainer.ts:1637-1655` - the launcher's removal is callable by machine as well as by request.
- `UPDATE: packages/computer/test/computer-devcontainer.test.ts` - a delete removes the volumes, and a later connect is told it was deleted.

## Steps

1. Read the entry of the machine a delete names.
2. Take the launcher's environment removal, with the deleting principal as the owner, when the entry names an environment.
3. Take the runtime's own removal for every other machine, as today.
4. Refuse a delete by another principal than the volume's owner, in the launcher's words.
5. Mark the environment id as removed, so a later connect gets the deleted error.

## Validation

- Test in `packages/computer/test/computer-devcontainer.test.ts` that a delete removes the containers, both volumes and the cached config.
- Test in the same file that the host refuses another owner's delete.
- Test in the same file that `root:` may delete an ownerless environment.
- `pnpm --filter @ahpd/computer test`, green.

## Resume

- **Done so far:** `owners.ts` reads an entry's environment with `environmentOf`. `made.remove` takes the environment's removal when the record names one, holding the launcher's call in `environmentRemoval`, and the runtime's own removal otherwise; both end in `forgetMachine`. The deleting principal reaches it through `provider.destroy` and `ComputerProvider.delete`, whose `owner` comes from `resourceDelete`, and through `ComputerRuntime.remove(id, owner)`.
- **Next action:** none for this task.
- **Open questions:** none.
- **Watch out for:** the owner argument was threaded through `runtime.ts` and `provider.ts`, which the task's Files did not list but the deleting principal cannot reach `made.remove` without. A machine with an environment entry on a host whose launcher is off is refused rather than removed by the runtime, because that would leave its volumes. The delete test sets `TMPDIR` because the plugin does not forward `devcontainer.environmentCache`.

