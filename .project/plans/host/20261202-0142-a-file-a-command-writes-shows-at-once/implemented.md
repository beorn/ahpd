---
title: A file a command writes shows at once - implemented
date: 2026-12-02
refs:
  - git://cac04f0ae4a5609503a7c30b9be34675521340c5
  - "[code://packages/sdk/src/host/facts.ts](../../../../packages/sdk/src/host/facts.ts)"
  - "[code://packages/sdk/src/sessions/changes.ts](../../../../packages/sdk/src/sessions/changes.ts)"
  - "[code://packages/sdk/test/changes-turn-writes.test.ts](../../../../packages/sdk/test/changes-turn-writes.test.ts)"
---

A file that a shell command writes during a turn now shows in the changesets before the turn ends.
By default the host reads the folder again every 2 s while a turn runs.
A deployment can choose a watch on the working tree instead.

## What was built

- [`code://packages/sdk/src/host/facts.ts`](../../../../packages/sdk/src/host/facts.ts) - the poll that runs while a turn runs, and the start and stop of each folder's watch.
- [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts) - the working-tree watch, which leaves out `.git/refs/agents`.
- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - the live daemon key `turnWrites`, `poll` by default or `watch`.
- [`code://packages/sdk/src/host/snapshots.ts`](../../../../packages/sdk/src/host/snapshots.ts) - the comment on why there is no recursive watcher, with the `watch` exception.
- A checkpoint write under `refs/agents/` causes no read, in both modes.
- The rebase on #601 joined three daemon keys, `sideChatSelection`, `queueAfterOwnCancel` and `turnWrites`.
- [`code://docs/sdk/HOST.md`](../../../../docs/sdk/HOST.md) and [`code://docs/updates/v0_17.md`](../../../../docs/updates/v0_17.md) describe the key.

## Verified

- `packages/sdk/test/changes-turn-writes.test.ts` covers both modes.
- `packages/server/test/server-root-config.test.ts` counts thirty daemon keys.
- PR #634 changed one case of the first file, which failed on Windows with `expected 5 to be 4`.
  It now asserts one fake timer before the tick, and that the tick reads the folder.

## Departures from the plan

- none
