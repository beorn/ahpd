---
title: A scratch folder goes on Windows - implemented
date: 2026-12-01
refs:
  - git://0bf2a5872
  - "[code://packages/sdk/src/host/chatworkspace.ts#L102-L109](../../../../packages/sdk/src/host/chatworkspace.ts#L102-L109)"
  - "[code://packages/sdk/src/host/lifecycle.ts#L917-L918](../../../../packages/sdk/src/host/lifecycle.ts#L917-L918)"
  - "[code://packages/sdk/test/host-files.test.ts#L152-L175](../../../../packages/sdk/test/host-files.test.ts#L152-L175)"
---

A session's or a chat's scratch folder is now removed with Node's retries. A file another process holds for a moment on Windows no longer leaves the folder behind after `disposeSession` answers.

## What was built

- [`code://packages/sdk/src/host/chatworkspace.ts`](../../../../packages/sdk/src/host/chatworkspace.ts) - `removeScratchFolder`, the one removal, with `maxRetries: 10` and `retryDelay: 100`.
- [`code://packages/sdk/src/host/lifecycle.ts`](../../../../packages/sdk/src/host/lifecycle.ts) - a session's scratch folder goes through it, and a failure is still one log line.
- [`code://packages/sdk/src/host/sessionmethods.ts`](../../../../packages/sdk/src/host/sessionmethods.ts) - a chat's scratch folder goes through it when its creation fails.
- [`code://packages/sdk/src/host/vscodemethods.ts`](../../../../packages/sdk/src/host/vscodemethods.ts) - a chat's scratch folder goes through it on a move and a teardown.
- [`code://packages/sdk/test/host-files.test.ts`](../../../../packages/sdk/test/host-files.test.ts) - a Windows-only case holds a file open for 300 ms and removes the folder at once.

## Verified

- `packages/sdk/test/host-files.test.ts` through the queue on Linux: 60 passed, 1 skipped, the skipped one the new Windows case.
- `pnpm typecheck` under the lock: passed.

## Departures from the plan

- None.

## Left for later

- The new case and the retry path run on `check-windows` on the PR; they cannot run on this Linux machine.
