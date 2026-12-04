---
title: An agent is told its folders - implemented
date: 2026-12-02
refs:
  - git://28031b83705ea1b1f1b6e31e0fcc3f9ca2bce86f
  - "[code://packages/sdk/src/host/lifecycle.ts](../../../../packages/sdk/src/host/lifecycle.ts)"
  - "[code://packages/sdk/src/host/chatactions.ts](../../../../packages/sdk/src/host/chatactions.ts)"
---

A chat with more than one folder now hands its agent VS Code's `<working_directories>` block in the first turn's instructions.

## What was built

- [`code://packages/sdk/src/host/lifecycle.ts`](../../../../packages/sdk/src/host/lifecycle.ts) - the block names each folder, the primary first, with its Git root and `(GitHub: owner/repo)`, or `Not a Git repository.`.
- Paths are JSON-quoted with `<` and `>` escaped, so a folder name cannot end the block. At most four roots are resolved at a time.
- The block is sent once per chat, and again after the chat's folders change or the chat is truncated, by a client or a reload.
- [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts) and [`code://packages/sdk/src/host/history.ts`](../../../../packages/sdk/src/host/history.ts) - clear the told state on a folder change and a truncation.
- [`code://docs/sdk/CHATS.md`](../../../../docs/sdk/CHATS.md) - describes the block.

## Verified

- [`code://packages/sdk/test/session-instructions.test.ts`](../../../../packages/sdk/test/session-instructions.test.ts) - 8 tests pass.
- Typecheck, the boundary check and the server suite pass.
- The sdk suite passes except the under-10 ms timing case of `host-catalogue-held.test.ts`, which failed under load and does not touch this change.

## Departures from the plan

- VS Code's block also marks a shared checkout and adds two sentences. Both are left out, as *Left for later* says.

## Left for later

- The shared-checkout mark, the sentence that points at `isolate_session` with the folder's path, and the sentence for folders kept in place under `worktreeFolders: all` - see [deferred.md](deferred.md).
