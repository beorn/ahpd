---
title: A run left running reads interrupted - implemented
date: 2026-12-01
refs:
  - git://4e57ca7f3
  - "[code://packages/agent-cofold/src/transcript.ts](../../../../packages/agent-cofold/src/transcript.ts)"
  - "[code://packages/agent-cofold/test/agent-cofold-store.test.ts](../../../../packages/agent-cofold/test/agent-cofold-store.test.ts)"
  - "[code://packages/agent-cofold/test/agent-cofold-plugin.test.ts](../../../../packages/agent-cofold/test/agent-cofold-plugin.test.ts)"
---

A cofold run that a dead process left `running` now reads back as an interrupted turn, not a finished one. Its state is `error`, and its last part is VS Code's `executionInterrupted` error, without `resumable`. The case that resumes a paused run now waits by the clock for the pause. It fails with the newest run's status when the pause never comes.

## What was built

- [`code://packages/agent-cofold/src/transcript.ts`](../../../../packages/agent-cofold/src/transcript.ts) - `CUT_OFF` beside `INTERRUPTED`, with the same `errorType` and message and no `resumable`. `turnsOf` reads `running` as `error`, ends the turn with `CUT_OFF`, and leaves `stopped` and `completed` as `complete`.
- [`code://packages/agent-cofold/test/agent-cofold-store.test.ts`](../../../../packages/agent-cofold/test/agent-cofold-store.test.ts) - a case that writes one run left `running` and reads it back with `turnsOf`.
- [`code://packages/agent-cofold/test/agent-cofold-plugin.test.ts`](../../../../packages/agent-cofold/test/agent-cofold-plugin.test.ts) - `pausedRun` polls every 10 ms until 10 s pass. It then throws with the newest run's status, or with no record when the session has none.

## Verified

- `packages/agent-cofold/test/agent-cofold-store.test.ts` through the queue: 55 passed, including the new case.
- `packages/agent-cofold/test/agent-cofold-plugin.test.ts` through the queue: 10 passed.
- `packages/agent-cofold/test/import-conversation.test.ts` through the queue: 2 passed.
- `pnpm typecheck` under the lock: passed.

## Departures from the plan

- Task 02 names only `pausedRun`, but its call site passed `join(root, 'cofold')`, a folder the store never writes to. The store is rooted at the plugin's `store` option, `root`. With the clock-based wait the case would always throw, so the call now passes `root`. The old loop returned before the deadline without ever finding the record, which is why the wrong path did not fail the case.
- The host transcript audit found every read goes through `ctx.transcriptOf`: `restoreSession`, `reloadSession`, the resume paths, the recorded-chat snapshot, and `outputs.ts`. The last reads live turns from `byChat` before any transcript. `reloadSession` waits out a running turn. No call reads a cofold session with a live run in this host.

## Left for later

- `check-windows` has not run here; it is the PR's check.
