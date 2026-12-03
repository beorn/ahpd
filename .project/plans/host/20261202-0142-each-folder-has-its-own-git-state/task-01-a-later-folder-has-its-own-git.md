---
title: A later folder has its own Git
status: todo
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/facts.ts#L122-L199](../../../../packages/sdk/src/host/facts.ts#L122-L199) - `metaOf`"
  - "[code://packages/sdk/src/host/facts.ts#L690-L715](../../../../packages/sdk/src/host/facts.ts#L690-L715) - the watches"
---

## Objective

Each folder of a session has its Git state, GitHub repository and pull request published under its folder key.
A chat's scope entry holds the state of the chat's own folders.

## Files

- `UPDATE: packages/sdk/src/host/facts.ts:122-199` - Git facts for each folder, `gitData` and `githubData` by folder key, and each chat's scope entry from its folders.
- `UPDATE: packages/sdk/src/host/facts.ts:690-715` - a watch for each folder of a session.
- `CREATE: packages/sdk/test/folder-git-state.test.ts` - two repositories, a chat on the second, and a change in the second.

## Steps

1. Read the Git facts of every folder of the session, not only the first.
2. Publish each folder's state under its key, with the folder-keys helper.
3. Give each chat's scope entry the state of its own first folder.
4. Watch each folder, and read only that folder again on its events.
5. Write the cases.

## Validation

- `folder-git-state.test.ts`: the second folder's branch is in its entry, not the first's.
- `folder-git-state.test.ts`: a commit in the second folder changes only its entry.
- Run the sdk suite through the test queue. It passes.

## Resume
