---
title: Each folder has its own Git state
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-folder-keys-say-whether-they-ignore-case/plan.md
  - plans/host/20261202-0142-a-chat-adds-and-removes-its-folders/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-chats-folders-change-and-each-folder-has-its-own-git.md
  - "[code://packages/sdk/src/host/facts.ts#L122-L199](../../../../packages/sdk/src/host/facts.ts#L122-L199) - the Git state of the session folder, also under each other chat's scope"
  - "[code://packages/sdk/src/host/facts.ts#L690-L715](../../../../packages/sdk/src/host/facts.ts#L690-L715) - one watch per folder"
  - "[code://packages/sdk/src/host/changesets.ts#L88-L92](../../../../packages/sdk/src/host/changesets.ts#L88-L92) - `dirOf`, the first folder only"
  - "[code://packages/sdk/src/repo/git.ts#L144-L176](../../../../packages/sdk/src/repo/git.ts#L144-L176) - the Git facts of one folder"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSessionRepositoriesMeta.ts#L6-L46 - `vscode.sessionRepositories`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSessionNonRepositoryFoldersMeta.ts#L6-L30 - `vscode.nonRepositoryFolders`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L1093-L1133 - how the host discovers each folder's repositories, with its conditions
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/browser/agentHostSessionFolders.ts#L69-L147 - the window reads each folder's Git state from any host
---

## Goal

Every folder of a session after the first has its own Git state, GitHub repository and pull request, under its folder scope.
A folder that is not a repository is named, and a repository found one level inside it gets its own Git state.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "sessionRepositories|nonRepositoryFolders" packages` - nothing.

### Runtime path

```
session folders -> Git facts per folder -> gitData and githubData by folder key -> vscode.nonRepositoryFolders, vscode.sessionRepositories -> window
```

### Gaps

- Only the first folder's Git state is read and published.
- Each other chat's `gitData` entry holds the session folder's state.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Every folder after the first has its own Git state under its folder scope | Softov, 2026-12-01, in the brief | 01 |
| ahpd publishes `vscode.nonRepositoryFolders` and `vscode.sessionRepositories`, and looks one level into a folder that is not a repository | Softov, 2026-12-01, in the brief | 02 |
| A folder in a repository names its own root, and a nested repository is listed with `kind: 'nested'`, with VS Code's bounds and conditions | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitStateService.ts#L1093-L1133 | 02 |
| Keys use the folder-keys plan's helper | (defaulted: one spelling for every key) | 01, 02 |

## Proposed architecture

- **Data flow** - `facts.ts` reads the Git facts of each folder and publishes each under its key; a chat's scope entry holds its own folders' state.
- **Layer responsibilities** - sdk host: per-folder facts and keys · sdk repo: the nested search.
- **Source-of-truth files** - [`code://packages/sdk/src/host/facts.ts`](../../../../packages/sdk/src/host/facts.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-later-folder-has-its-own-git](task-01-a-later-folder-has-its-own-git.md) | done | - |
| [02 - a-folder-names-its-repositories](task-02-a-folder-names-its-repositories.md) | done | 01 |

## Risks and tradeoffs

- More folders mean more `git status` runs and more watches. - Each folder is read on the events its own watch sends, as the first is today.

## Resume state

- **Done so far:** [task-01-a-later-folder-has-its-own-git.md](task-01-a-later-folder-has-its-own-git.md) and [task-02-a-folder-names-its-repositories.md](task-02-a-folder-names-its-repositories.md). Each folder of a session is read and published with its own git facts. A folder that is not a repository is named, and each repository one level inside it is listed with its own Git state. A folder that is in a repository names its own root, and the map is written only where VS Code writes it. `folder-git-state.test.ts` has 8 cases, all passing; `host-github.test.ts` has 35 and `changes-refresh.test.ts` has 45. `tsc` and `pnpm boundary` pass.
- **Next action:** none. The plan's tasks are done, and the reviewer runs the suites.
- **Open questions:** none.
- **Watch out for:** a 1.148 window reads none of the new keys; a window from VS Code main reads them from any host.

## Final verification checklist

- [ ] A session of two repositories publishes the Git state of each under its key.
- [ ] A plain folder with two repositories inside lists both as nested.
- [ ] The sdk suite passes, and `check-windows` passes.
