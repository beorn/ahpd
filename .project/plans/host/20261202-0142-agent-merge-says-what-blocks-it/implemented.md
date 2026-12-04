---
title: Agent Merge says what blocks it - implemented
date: 2026-12-02
refs:
  - git://f5d3f7c8af25c79d396c719282ac54941fa46ab9
  - "[code://packages/sdk/src/host/agentmerge.ts](../../../../packages/sdk/src/host/agentmerge.ts)"
  - "[code://packages/sdk/src/repo/github.ts](../../../../packages/sdk/src/repo/github.ts)"
---

Agent Merge now says what holds it, as VS Code's does.
A deferred rerun runs later, single sign-on and a missing pull request are posted in the chat, and a repair turn names its activity.

## What was built

- [`code://packages/sdk/src/host/agentmerge.ts`](../../../../packages/sdk/src/host/agentmerge.ts) - a rerun asked while the run's attempt still goes is kept on the watch. It runs once that attempt ends, if the gate still fails on it. It is dropped when the head moves or CI repair is off.
- [`code://packages/sdk/src/repo/github.ts`](../../../../packages/sdk/src/repo/github.ts) - a read refused for single sign-on keeps the page in `X-GitHub-SSO`, on the token route and through `gh api -i`.
- Agent Merge posts a notice in the chat with that link, and again after an hour.
- When no pull request turns up for the watched branch for five minutes, Agent Merge posts one notice in the chat.
- Each notice is a request-hidden `systemNotification` turn with one part, `_meta.kind` `agentMergeBlocked`, completed at once and kept in history. A notice raised during a turn waits for the turn's end.
- [`code://packages/sdk/src/host/systemturnactivity.ts`](../../../../packages/sdk/src/host/systemturnactivity.ts) and [`code://packages/sdk/src/host/catalogue.ts`](../../../../packages/sdk/src/host/catalogue.ts) - a repair turn names its activity.
- Its message carries `_meta['vscode.chat.agentMerge']`.
- The session summary shows VS Code's label, such as "Agent Merge: Fixing CI...", unless the agent reports its own activity.

## Verified

- [`code://packages/sdk/test/agentmerge-watch.test.ts`](../../../../packages/sdk/test/agentmerge-watch.test.ts) covers the reruns, both notices with VS Code's text, the escaped link, and a notice after a running turn.
- [`code://packages/sdk/test/github.test.ts`](../../../../packages/sdk/test/github.test.ts) covers the single sign-on page on both routes.
- [`code://packages/sdk/test/host-catalogue.test.ts`](../../../../packages/sdk/test/host-catalogue.test.ts) covers the activity label.
- The sdk and server suites pass. The computer suite fails only on the random leftover case of `computer-git-fetch`, which has a problem file.

## Departures from the plan

- On Softov's word, the two notices go into the chat in VS Code's words, as turns the host writes. The plan had them as a link in the watch state only.
- The read that raises the notices now runs during a turn. A repair turn, a merge and a branch-change stop still wait for the turn to end.
