---
title: Agent Merge runs per folder - implemented
date: 2026-12-03
refs:
  - git://ae6ab077c78ec8f80bed9d431e0c7d80fd4f727f
  - "[code://packages/sdk/src/host/agentmerge.ts](../../../../packages/sdk/src/host/agentmerge.ts)"
  - "[code://packages/sdk/src/host/common.ts](../../../../packages/sdk/src/host/common.ts)"
  - "[code://packages/sdk/test/agentmerge-folders.test.ts](../../../../packages/sdk/test/agentmerge-folders.test.ts)"
---

Agent Merge runs for one folder of a session, not for the session as a whole.
Each enabled folder has its own watch on its own branch and pull request.

## What was built

- [`code://packages/sdk/src/host/agentmerge.ts`](../../../../packages/sdk/src/host/agentmerge.ts) - a window's `agentMerge.folders` entry turns Agent Merge on for that folder, with `enabled`, `overrides`, `chat` and `readyIgnoredChecks`.
- A legacy `agentMerge` value stands for the session folder until it has an entry.
- A window's write is laid over the entries the host holds, folder by folder. An entry for a folder the session does not work in, or a `chat` that is not one of the session's chats, is dropped.
- `setAgentMergeEnabled` and `create-pr` write the entry of the chat's folder. The entry turns off when disabled or when its watch stops.
- A repair runs in the entry's chat, else the default chat, else the first chat on the folder, never a tool chat.
- While the root key `artifactIntegrations` is on, every watch stops and the four tools are hidden. No entry is touched, and the enabled folders resume when it goes off.
- [`code://packages/sdk/src/host/common.ts`](../../../../packages/sdk/src/host/common.ts) - `AGENT_MERGE_SESSION_KEYS` keeps the four keys from the backend and out of `HOSTS_OWN`, so a change restarts nothing.
- `docs/sdk/SESSIONS.md` and two release lines in `docs/updates/v0_17.md` describe it.

## Verified

- `agentmerge-folders.test.ts` has 12 cases, and `agentmerge-watch.test.ts` has 44.
- `packages/sdk` 5968 pass and `packages/server` 2130.
- `tsc` and boundary are clean.

## Departures from the plan

- The four keys are in `AGENT_MERGE_SESSION_KEYS` in `common.ts`, not in `HOSTS_OWN` as task 01 said, because `HOSTS_OWN` keys restart the backend.

## Left for later

- A restart does not resume the watches, and nothing writes `agentMerge.controller.folders` - see [deferred.md](deferred.md).
