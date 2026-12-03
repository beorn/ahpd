---
title: An environment is recorded as a computer
status: done
depends: []
layer: "computer"
refs:
  - "[code://packages/computer/src/plugin.ts#L2569-L2574](../../../../packages/computer/src/plugin.ts#L2569-L2574) - `onAdopted`, the record a container with no label of ours gets"
  - "[code://packages/computer/src/plugin.ts#L2600-L2612](../../../../packages/computer/src/plugin.ts#L2600-L2612) - the folder `connect` wrapper this copies"
  - "[code://packages/computer/src/owners.ts#L85](../../../../packages/computer/src/owners.ts#L85) - the `adopted` field of an entry"
---

## Objective

A connected environment's container has a `computers.json` entry, is listed in `computer://` and is metered from its connect.

## Files

- `UPDATE: packages/computer/src/owners.ts` - an entry may carry `environment: <environmentId>` beside `adopted`.
- `UPDATE: packages/computer/src/plugin.ts:2594-2654` - wrap `connectEnvironment` in `registerContainers`.
- `UPDATE: packages/computer/src/devcontainer.ts` - the launcher's `connectEnvironment` answers the container id it reached.
- `UPDATE: packages/computer/test/computer-devcontainer.test.ts` - an environment connected, listed, owned and metered.

## Steps

1. Answer the prepared container's id from the launcher's `connectEnvironment` to the plugin.
2. Wrap `connectEnvironment` in `registerContainers`, and queue it by environment id, as the folder calls queue by folder.
3. Claim an adopted entry for the container, with its environment id and the owner the volume names.
4. Leave the owner out when the volume has no `ahpd.environment.owner`, so the host pays for the machine.
5. Open the machine's stretch with `open`, as the folder `connect` does.
6. List the entry in `computer://` through the path adopted containers already take.
7. Leave VS Code's id labels and the volume labels as they are.

## Validation

- Test in `packages/computer/test/computer-devcontainer.test.ts` that `computer://` lists a connected environment with its owner and an open stretch.
- Test in the same file that the host pays for an environment with no owner label.
- `pnpm --filter @ahpd/computer test`, green.

## Resume

- **Done so far:** the launcher's `connectEnvironment` answers the `containerId` it reached and the owner its volume records, through `EnvironmentConnectResult` and `DevContainerPort` in `devcontainer.ts`. `PreparedEnvironment` carries that owner, read back from the volume's labels. An entry in `owners.ts` may hold `environment`, and `claimAdopted` writes it beside `adopted` and the owner. `registerContainers` wraps `connectEnvironment`, queued by environment id, claims the adopted entry, and opens the stretch.
- **Next action:** none for this task.
- **Open questions:** none.
- **Watch out for:** the scripts' exact result added `containerId`, so `environments.test.ts` asserts it too. The listing's `owner` still comes from container labels, so the test reads the owner from `computers.json` and the usage entry, not from `provider.list`.

