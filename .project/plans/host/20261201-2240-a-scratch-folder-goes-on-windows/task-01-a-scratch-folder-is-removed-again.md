---
title: A scratch folder is removed again
status: implemented
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/lifecycle.ts#L907-L918](../../../../packages/sdk/src/host/lifecycle.ts#L907-L918) - the session's removal"
  - "[code://packages/sdk/src/host/chatworkspace.ts#L102-L105](../../../../packages/sdk/src/host/chatworkspace.ts#L102-L105) - the chat's removal"
---

## Objective

One function removes a scratch folder with `rm` and Node's retries. The session's removal and the chat's removal both use it.

## Files

- `UPDATE: packages/sdk/src/host/chatworkspace.ts:102-105` - `removeChatScratchFolder` becomes the shared removal, with `maxRetries: 10` and `retryDelay: 100`.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:907-918` - the session's scratch folder goes through the shared removal; the log line on a failure stays.
- `UPDATE: packages/sdk/test/host-files.test.ts` - a Windows case for a folder with a file held open.

## Steps

1. Give the shared removal in `chatworkspace.ts` the options `recursive`, `force`, `maxRetries: 10` and `retryDelay: 100`.
2. Name it for what it removes, a scratch folder, and export it.
3. Make the removal in `lifecycle.ts` call it, and keep its `catch` that logs the failure.
4. Add a case that runs only on Windows, and open a file in a folder.
5. Close the file after 300 ms, and remove the folder at once.
6. Assert that the folder is gone when the removal answers.

## Validation

- Run `packages/sdk/test/host-files.test.ts` through the queue. It passes, and vitest skips the new case off Windows.
- Run `pnpm typecheck` under the lock. It passes.
- On the PR, `check-windows` runs the new case and passes.

## Resume

Built. `removeChatScratchFolder` is now `removeScratchFolder`, exported with `maxRetries: 10` and `retryDelay: 100`; the session's removal in `lifecycle.ts` calls it and keeps its log. A Windows-only case in `host-files.test.ts` holds a file open for 300 ms and removes the folder at once. `host-files.test.ts` passes through the queue with the new case skipped on Linux, and `pnpm typecheck` passes under the lock. The worktree had no `node_modules`, so `pnpm install` ran first. The new case runs only on `check-windows`.

