---
title: Agent Merge watches each folder
status: done
depends: [task-01-agent-merge-reads-folder-settings.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/agentmerge.ts#L459-L491](../../../../packages/sdk/src/host/agentmerge.ts#L459-L491) - the watches by chat and `folderOf`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/AGENTS.md#L685 - the repair chat order
---

## Objective

Each enabled folder has its own watch, lookup and pull request, and its repairs run in VS Code's chat order.

## Files

- `UPDATE: packages/sdk/src/host/agentmerge.ts:459-491` - watches keyed by session and folder key; the folder's Git state and pull request from its own facts.
- `UPDATE: packages/sdk/test/agentmerge-folders.test.ts` - two folders with two pull requests, and the repair chat in each case.
- `UPDATE: docs/sdk/SESSIONS.md` - Agent Merge per folder.

## Steps

1. Key the watches by session and folder key instead of by chat.
2. Read each watch's branch and pull request from its folder's Git state.
3. Run a repair in the entry's chat, else the default chat, else the first chat on the folder.
4. Never run a repair in a tool chat.
5. Write the cases and the docs.

## Validation

- `agentmerge-folders.test.ts`: two folders keep two watches on two pull requests.
- `agentmerge-folders.test.ts`: a folder with no recorded chat repairs in the default chat.
- Run the sdk suite through the test queue. It passes.

## Resume

Watches are keyed by session and folder key. A folder's branch and pull request come from its own facts (`githubData[key]`, and the branch read from the folder). The repair chat is the entry's, else the default chat, else the first chat on the folder, never a tool chat. Docs in `docs/sdk/SESSIONS.md`, release notes in `docs/updates/v0_17.md`.
Tests: `packages/sdk/test/agentmerge-folders.test.ts`.
