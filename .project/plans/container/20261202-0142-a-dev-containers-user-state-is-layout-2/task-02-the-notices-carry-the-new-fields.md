---
title: The notices carry the new fields
status: done
depends: [task-01-the-script-moves-to-layout-2.md]
layer: "sdk, computer"
refs:
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostExtensionProtocol.ts#L83-L116 - the `userState` fields
  - "[code://packages/sdk/src/types/containers.ts#L198-L216](../../../../packages/sdk/src/types/containers.ts#L198-L216) - `ContainerSink` and its `userState`"
---

## Objective

A `vscode/devContainers/userState` notice carries layout 2's fields and skip reasons, in VS Code's names.

## Files

- `UPDATE: packages/sdk/src/types/containers.ts` - the new optional fields of `ContainerUserState`.
- `UPDATE: packages/computer/src/userstate.ts` - read the new progress lines into those fields.
- `UPDATE: packages/computer/test/userstate.test.ts` - each skip reason and the folder counts reach the notice.

## Steps

1. Add `restoredFolders`, `movedFolders`, `createdFolders`, `existingFolders`, `skippedFolders` and `skipReasons` to the notice type.
2. Add `scriptUser`, the capability flags, `stateOwner`, `volumeOwner` and the container flags VS Code's validator names.
3. Parse each from the script's progress lines, as VS Code's host does.
4. Send `skipped` outcomes with VS Code's reason names.

## Validation

- `packages/computer/test/userstate.test.ts`: a run that skips for each reason sends that reason, and a move sends its counts.
- `pnpm --filter @ahpd/computer test` and `pnpm --filter @ahpd/sdk test`, green.

## Resume

- **Done so far:** `packages/sdk/src/types/containers.ts` has the folder counts, `scriptUser`, the capability flags, `stateOwner` and `volumeOwner`. It adds the container flags and `skipped` in the outcome note, all at `9f04a0193e28`. `packages/computer/src/userstate.ts` reads each progress line into those fields. `packages/computer/src/devcontainer.ts` and `packages/computer/src/environments.ts` send `skipped` with VS Code's reason name. The tests send each of the five skip outcomes and a move's counts in the notice.
- **Next action:** none for this task.
- **Open questions:** none.
- **Watch out for:** the container flags are on the type, but nothing reads a container's `HostConfig`, so they are absent from notices for now. `missingCapabilities` stays out of the notice because VS Code's validator does not name it.

