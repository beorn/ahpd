---
title: A turn can watch its folders
status: todo
depends: [task-01-a-turn-polls-its-folders.md]
layer: "sdk sessions, sdk host"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L2082-L2112](../../../../packages/sdk/src/sessions/changes.ts#L2082-L2112) - the Git-directory watch, whose coalescing the new watch reuses"
  - "[code://packages/sdk/src/host/snapshots.ts#L500-L505](../../../../packages/sdk/src/host/snapshots.ts#L500-L505) - the comment that explains why there is no recursive watcher"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostFileMonitorService.ts#L22 - the excluded paths
---

## Objective

Under `turnWrites: watch`, each folder of a session with a running turn has a recursive watch on its working tree.
The watch leaves out `.git/refs/agents`, and a watch that failed is tried again when a turn starts or ends.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:2082-2112` - an optional `watchTree(dir, onChange)` beside `watch`, recursive, with the same 150 ms coalescing.
- `UPDATE: packages/sdk/src/types/changes.ts:411` - `watchTree` on the changes source, optional.
- `UPDATE: packages/sdk/src/host/facts.ts:690-715` - under `watch`, the turn opens `watchTree` instead of the timer, and closes it at the turn's end.
- `UPDATE: packages/sdk/src/host/snapshots.ts:500-505` - the comment names `turnWrites: watch` as the opt-in exception.
- `UPDATE: packages/sdk/test/changes-turn-writes.test.ts` - the same file under `watch`, a checkpoint write, and a failed watch.

## Steps

1. Open `fs.watch(dir, { recursive: true })` in `watchTree`, and coalesce events for 150 ms.
2. Drop an event whose path is under `.git/refs/agents`.
3. Answer `undefined` from `watchTree` when the watch fails, and log one line.
4. Try a failed watch again when a turn starts or ends.
5. Close the watch when the turn ends.
6. Update the comment in `snapshots.ts`.
7. Write the cases.

## Validation

- `changes-turn-writes.test.ts`: under `watch`, the file shows without advancing any timer past 150 ms.
- `changes-turn-writes.test.ts`: a write under `.git/refs/agents` causes no read.
- `changes-turn-writes.test.ts`: a watch that throws leaves the turn-end read working.
- Run the sdk suite through the test queue, and `check-windows` on the PR. Both pass.

## Resume
