---
title: Agent Merge runs per folder
domain: host
status: active
priority: low
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-each-folder-has-its-own-git-state/plan.md
  - plans/host/20261202-0142-agent-merge-counts-the-checks-that-matter/plan.md
  - plans/host/20261202-0142-agent-merge-says-what-blocks-it/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-chats-folders-change-and-each-folder-has-its-own-git.md
  - "[code://packages/sdk/src/host/agentmerge.ts#L459-L491](../../../../packages/sdk/src/host/agentmerge.ts#L459-L491) - one watch per chat, on the chat's first folder"
  - "[code://packages/sdk/src/host/agentmerge.ts#L120-L140](../../../../packages/sdk/src/host/agentmerge.ts#L120-L140) - `enable` and `enableFor`, the ways Agent Merge turns on today"
  - "[code://packages/sdk/src/host/facts.ts#L189-L194](../../../../packages/sdk/src/host/facts.ts#L189-L194) - `workingDirectoryKeys`, which makes a VS Code main window send `agentMerge.folders`"
  - git://aa8b6108589a - VS Code runs Agent Merge per repository
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/AGENTS.md#L685 - `agentMerge.folders` and `agentMerge.controller.folders`, and the repair chat
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentMerge.ts#L612-L750 - reading, merging and re-keying the folder entries
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/browser/baseAgentHostSessionsProvider.ts#L7560-L7676 - the window writes `agentMerge.folders` when the host names the folder's key
---

## Goal

Each folder scope of a session runs Agent Merge on its own pull request, with its own Git state, lookup and watch.
A VS Code window's `agentMerge.folders` setting turns it on for a folder.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "agentMerge\.folders|'agentMerge'" packages/sdk/src` - nothing: ahpd reads no Agent Merge session config.
- A VS Code main window already sends `agentMerge.folders` to ahpd for a session folder with GitHub facts, because ahpd publishes its key.

### Runtime path

```
session/configChanged { agentMerge.folders } -> one entry per folder key -> a watch per enabled folder -> repair turn in the folder's chat
```

### Gaps

- ahpd ignores `agentMerge.folders`, which a window from VS Code main already sends.
- One watch per chat, on the chat's first folder.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Each folder scope can run Agent Merge on its own pull request, after the two Git plans | Softov, 2026-12-01, in the brief | 01, 02 |
| The check fix goes first | Softov, 2026-11-30, in the brief | - |
| ahpd reads `agentMerge.folders`, keyed by folder key, and keeps the host's state per folder | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/AGENTS.md#L685 | 01 |
| A repair runs in the chat that turned Agent Merge on, else the default chat, else the first chat on the folder | Softov, 2026-12-01, in the brief | 02 |
| A legacy `agentMerge` value describes the session folder until a folder entry exists | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/AGENTS.md#L685 | 01 |
| The plan waits for the artifact-integrations research note; task 01 reads it first and stops to ask if the note moves Agent Merge | Softov, 2026-12-01: "Wait for the note" | 01 |
| The note does not move Agent Merge's state: while the root key `artifactIntegrations` is on, Agent Merge stops each folder's runtime and hides its tools, nothing clears the folder entries, and the enabled folders resume when it goes off | [research/vscode-artifact-integrations.md](../../../research/vscode-artifact-integrations.md), and Softov, 2026-12-03, in *Agent Merge's saved choices stay Agent Merge's* of `specs/git-and-changes.md` | 01 |

## Proposed architecture

- **Data flow** - the session config's folder entries become one Agent Merge state per folder key; the tool and `create-pr` write the same entries.
- **State flow** - a watch per enabled folder, keyed by session and folder key instead of by chat.
- **Layer responsibilities** - sdk host: `agentmerge.ts` and the session config read.
- **Source-of-truth files** - [`code://packages/sdk/src/host/agentmerge.ts`](../../../../packages/sdk/src/host/agentmerge.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - agent-merge-reads-folder-settings](task-01-agent-merge-reads-folder-settings.md) | done | - |
| [02 - agent-merge-watches-each-folder](task-02-agent-merge-watches-each-folder.md) | done | 01 |

## Risks and tradeoffs


## Resume state

- **Done so far:** tasks 01 and 02, in the sdk host: the folder entries are read, merged and written, each folder has its own watch, and the pause for `artifactIntegrations` is built. `agentmerge-folders.test.ts` covers them.
- **Next action:** the final checklist below, then `implemented.md` and `status: built`, which the builder does not set.
- **Open questions:** none.
- **Watch out for:** the keys `agentMerge`, `agentMerge.folders`, `agentMerge.controller` and `agentMerge.controller.folders` are listed in `AGENT_MERGE_SESSION_KEYS` in `common.ts`, not in `HOSTS_OWN` as task 01 said: `HOSTS_OWN` keys restart the backend and these do not. The host-owned `agentMerge.controller.folders` is not written yet. A restarted host does not start a watch by itself; the next change to the session's entries does.

## Final verification checklist

- [ ] A session of two repositories runs Agent Merge on each pull request, each with its own watch.
- [ ] A VS Code main window's toggle on ahpd turns Agent Merge on for that folder.
- [ ] The sdk suite passes.
