---
title: Agent Merge reads folder settings
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/agentmerge.ts#L120-L140](../../../../packages/sdk/src/host/agentmerge.ts#L120-L140) - `enable` and `enableFor`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentMerge.ts#L612-L750 - VS Code's folder entries
---

## Objective

ahpd reads `agentMerge.folders` from a session's config, one entry per folder key, and the tool and `create-pr` write the same entries.

## Files

- `UPDATE: packages/sdk/src/host/agentmerge.ts:120-140` - the state per folder key, read from `agentMerge.folders`, with the legacy `agentMerge` value as the session folder's.
- `UPDATE: packages/sdk/src/host/common.ts:123-127` - `agentMerge`, `agentMerge.folders` and the controller keys in `HOSTS_OWN`.
- `CREATE: packages/sdk/test/agentmerge-folders.test.ts` - a window's folder entry, a legacy entry, and the tool's write.

## Steps

1. Read the brief *artifact-integrations* and its research note, and stop to ask Softov if they move Agent Merge's state.
2. Read each `agentMerge.folders` entry: `enabled`, `overrides`, `chat` and `readyIgnoredChecks`.
3. Read a legacy `agentMerge` value as the session folder's entry until a folder entry exists.
4. Merge a client's entry into the others by folder key, as `mergeClientAgentMergeFolders` does.
5. Make the tool and `create-pr` write the folder entry of the chat's folder.
6. Write the cases.

## Validation

- `agentmerge-folders.test.ts`: a window's entry turns Agent Merge on for that folder only.
- `agentmerge-folders.test.ts`: the tool's write appears as a folder entry.
- Run the sdk suite through the test queue. It passes.

## Resume

Step 1 is answered: the research note says artifact integrations do not move Agent Merge's state, and Softov's answer of 2026-12-03 keeps saved choices as Agent Merge's. Built the pause with it, as the plan's *Answers* says.
Steps 2 to 6 are in `packages/sdk/src/host/agentmerge.ts` (`readAgentMergeFolderEntries`, `mergeClientAgentMergeFolders`, `writeEntry`), `common.ts` (`AGENT_MERGE_SESSION_KEYS`, in place of `HOSTS_OWN`), `chatactions.ts`, `actions.ts`, `resourcemethods.ts` and `tools/agentmerge.ts`.
Tests: `packages/sdk/test/agentmerge-folders.test.ts`.
