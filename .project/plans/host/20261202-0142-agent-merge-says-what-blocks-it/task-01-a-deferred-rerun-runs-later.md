---
title: A deferred rerun runs later
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/agentmerge.ts#L1051-L1066](../../../../packages/sdk/src/host/agentmerge.ts#L1051-L1066) - `rerunFailedWorkflow`"
  - "[code://packages/sdk/src/tools/agentmerge.ts#L80](../../../../packages/sdk/src/tools/agentmerge.ts#L80) - the tool's text"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L1228-L1253 - the reruns to copy
---

## Objective

A rerun asked for a workflow that still runs is kept on the watch, and runs when that attempt ends.

## Files

- `UPDATE: packages/sdk/src/host/agentmerge.ts:1051-1066` - keep the deferred rerun on the watch.
- `UPDATE: packages/sdk/src/host/agentmerge.ts` - the tick runs a kept rerun whose attempt ended.
- `UPDATE: packages/sdk/test/` - the rerun suite; find it with `rg -ln "rerunFailedWorkflow|deferred" packages/sdk/test`.

## Steps

1. Keep the run id, the head and `failedJobsOnly` when a rerun answers `deferred`.
2. On each tick, run a kept rerun whose attempt has ended.
3. Drop it when CI repair is off or the head moved.
4. Keep it when the gate that waits for its jobs reports their failure.
5. Leave the tool's text as it is; it is true now.

## Validation

- A deferred rerun runs on the first tick after its attempt ends.
- It does not run after a push to the head, or with CI repair off.

## Resume

Built. A `deferred` rerun is kept on the watch and run on a tick once its jobs are all completed. It is dropped when CI repair is off, the head moved, or the gate no longer fails. Tests in `agentmerge-watch.test.ts` cover the run, the head move and CI repair off.