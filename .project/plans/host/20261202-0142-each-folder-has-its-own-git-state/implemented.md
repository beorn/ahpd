---
title: Each folder has its own Git state - implemented
date: 2026-12-02
refs:
  - git://73f7196bd3997e258666cc588145eff19e2f8e02
  - "[code://packages/sdk/src/host/facts.ts](../../../../packages/sdk/src/host/facts.ts)"
  - "[code://packages/sdk/src/repo/git.ts](../../../../packages/sdk/src/repo/git.ts)"
---

Every session folder after the first has its own Git state, GitHub repository and pull request, as VS Code's host keeps them.
A folder that is not a repository is named, and each repository one level inside it is read under its own root.

## What was built

- [`code://packages/sdk/src/host/facts.ts`](../../../../packages/sdk/src/host/facts.ts) - each later folder is read and published under its folder scope. A commit in one folder reads that folder and no other.
- `vscode.nonRepositoryFolders` names the later folders that Git says are not repositories.
- `vscode.sessionRepositories` follows VS Code's `_discoverRepositories`: `folder` and `nested` entries, a root that another folder already is skipped, at most 16 folders and 16 reads.
- The map is published only for a nested repository, a folder below its repository's root, or more than one folder in a repository.
- [`code://packages/sdk/src/repo/git.ts`](../../../../packages/sdk/src/repo/git.ts) and [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts) - the discovery and the types.
- [`code://docs/sdk/SESSIONS.md`](../../../../docs/sdk/SESSIONS.md) documents the keys.

## Verified

- `folder-git-state.test.ts` has 8 cases, `host-github.test.ts` 35, and `changes-refresh.test.ts` 45. All pass.
- `tsc` and `pnpm boundary` pass.
- `computer-git-fetch.test.ts` has a known leftover bring-back case, tracked in `.project/problems/a-bring-back-leftover-check-reads-other-files-folders.md`.

## Departures from the plan

- The repositories map was first built from nested repositories alone and published whenever one was found. It now follows VS Code's rules.
- The rebase on #590 was merged by hand in `facts.ts`.
- The first folder's Git state carries the recorded base ref's names, and each folder is refreshed against its sessions' base ref.

## Left for later

- A 1.148 window reads none of the new keys. A window from VS Code main reads them from any host.
