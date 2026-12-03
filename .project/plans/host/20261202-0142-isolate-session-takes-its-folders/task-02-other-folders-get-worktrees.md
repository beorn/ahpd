---
title: Other folders get worktrees
status: done
depends: [task-01-isolate-session-takes-folders.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L2560-L2575](../../../../packages/sdk/src/host/tooling.ts#L2560-L2575) - `setWorkspace`, the move kept with the turn"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1320-L1375](../../../../packages/sdk/src/host/lifecycle.ts#L1320-L1375) - `moveChatWorkspace` and the `beside` map"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1657-L1716](../../../../packages/sdk/src/host/lifecycle.ts#L1657-L1716) - `cutTree`"
---

## Objective

After the turn ends, each other folder the call named gets a worktree of its own, one per checkout.
The chat keeps every folder it did not pass, and a folder whose tree fails stays where it was.

## Files

- `UPDATE: packages/sdk/src/host/tooling.ts:2560-2575` - the kept move carries the other folders beside the chat's folder.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:1320-1375` - `moveChatWorkspace` cuts one tree per checkout, replaces each folder by its tree, and keeps the rest of the chat's folders.
- `CREATE: packages/sdk/test/isolate-folders.test.ts` - two repositories, two folders of one checkout, a folder whose cut fails, and the chat's folder with another.

## Steps

1. Find each folder's repository root, five at a time.
2. Group the folders by checkout, and cut one tree per checkout, one after another.
3. Show "Creating a worktree for <name> (n of m)" as the chat's activity while a tree is cut.
4. Replace each folder by its path inside the new tree.
5. Keep a folder whose cut failed, and log one line naming it.
6. Record each tree in the session's `additionalWorktrees`.
7. Keep the chat's folders it did not pass in `beside`.
8. Write the cases.

## Validation

- `isolate-folders.test.ts`: two folders of one checkout share one tree.
- `isolate-folders.test.ts`: the chat moved with one other folder keeps a third folder untouched.
- `isolate-folders.test.ts`: archiving the session removes every tree.
- Run the sdk suite through the test queue. It passes.

## Resume

- `moveChatWorkspace` reads the call's other folders, looks each repository up five at a time, and groups the folders by checkout.
- A folder of the chat's own checkout moves into the chat's new tree; every other checkout gets one tree, cut from its own `HEAD` and recorded in the session's `additionalWorktrees`.
- The chat shows `Creating a worktree for <name> (n of m)` while each checkout's tree is cut, as VS Code's host does.
- Each folder is replaced by its path inside its tree; a folder whose cut failed logs one line and stays where it was.
- The chat keeps the folders the call did not name, in `beside`; the continuation names each new path.
- `isolate-folders.test.ts`: two checkouts, two folders of one checkout, a checkout whose cut fails, a folder not named, and a dispose that removes every tree.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass; `isolate-folders.test.ts`, `host-tools.test.ts` and `sessiontools.test.ts` pass.
