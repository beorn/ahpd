---
title: isolate_session takes its folders - implemented
date: 2026-12-02
refs:
  - git://8cd01ff5831903f015bc3c139baad7aa89f2e5ad
  - "[code://packages/sdk/src/tools/session.ts](../../../../packages/sdk/src/tools/session.ts)"
  - "[code://packages/sdk/src/host/sessionmethods.ts](../../../../packages/sdk/src/host/sessionmethods.ts)"
  - "[code://packages/sdk/src/host/sessionconfig.ts](../../../../packages/sdk/src/host/sessionconfig.ts)"
  - "[code://packages/sdk/test/isolate-folders.test.ts](../../../../packages/sdk/test/isolate-folders.test.ts)"
---

`isolate_session` takes VS Code's `folders` input, so an agent that follows VS Code's description is not refused.
The chat's own folder moves the chat to a new worktree, and each other folder gets a worktree of its own.
A session config key cuts a worktree for every Git folder at the first send.

## What was built

- [`code://packages/sdk/src/tools/session.ts`](../../../../packages/sdk/src/tools/session.ts) - the required `folders` array, with VS Code's description, checks, refusals, answers and display. The host lists the folders the chat can pass, through `ToolCall.isolatableFolders()`.
- [`code://packages/sdk/src/host/sessionmethods.ts`](../../../../packages/sdk/src/host/sessionmethods.ts) - after the turn, each other checkout gets one tree cut from its own `HEAD`, and each folder moves into its tree.
- The chat shows `Creating a worktree for <name> (n of m)` while a tree is cut. The chat keeps the folders it did not pass, and a folder whose cut failed stays in place.
- Every tree a chat's move made is marked with that chat. The session summary lists the marks in `vscode.isolatedChatWorktrees`, and a chat that moves to another session takes its marks with it.
- [`code://packages/sdk/src/host/sessionconfig.ts`](../../../../packages/sdk/src/host/sessionconfig.ts) - `worktreeFolders`, with VS Code's title, labels and default `primary`. It is offered unless the session is known to start with fewer than two folders.
- With worktree isolation and `all`, the first send cuts a tree for each other Git checkout. Later sends wait, because the cuts run inside the restart.
- `UPSTREAM.md` ticks the `isolate_session` box.

## Verified

- `isolate-folders.test.ts` has 10 tests: two checkouts, two folders of one checkout, a failed cut, a folder not named, a dispose, the marks, and `worktreeFolders`.
- `sessiontools.test.ts` and `host-tools.test.ts` cover the schema, the question and each refusal.
- `tsc` and `pnpm boundary` pass.
- The sdk suite was left to the reviewer.

## Departures from the plan

- `session-config-order.test.ts` expects `worktreeFolders` after `worktreeSymlinkFolders`, where VS Code's host puts it. It is on the new-session form and not on a running session with one folder.

## Left for later

- Nothing.
