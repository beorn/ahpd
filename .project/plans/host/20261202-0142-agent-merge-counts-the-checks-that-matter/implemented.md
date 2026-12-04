---
title: Agent Merge counts the checks that matter - implemented
date: 2026-12-02
refs:
  - git://9b30e5f861b2fc86e5c73228eaf5070b9a904c0a - #572
  - "[code://packages/sdk/src/repo/github.ts](../../../../packages/sdk/src/repo/github.ts)"
  - "[code://packages/sdk/src/host/agentmerge.ts](../../../../packages/sdk/src/host/agentmerge.ts)"
---

Agent Merge no longer merges a pull request with red checks when the base branch requires none.
It classifies checks as VS Code's Agent Merge does.

## What was built

- [`code://packages/sdk/src/repo/github.ts`](../../../../packages/sdk/src/repo/github.ts) - the GitHub port reads the base's required contexts from its protection and its rulesets, kept five minutes per branch with the branch name's case.
- The port reads every page of check runs and the check suites expected on the head.
- While a required check runs, the port reads the jobs its workflow lists in `needs:`. The daemon hands in its YAML reader, so the sdk has no YAML dependency. A head's parsed jobs are kept across polls.
- [`code://packages/sdk/src/host/agentmerge.ts`](../../../../packages/sdk/src/host/agentmerge.ts) - with required checks, a required check counts, and so do the jobs it needs while it runs. A finished required check decides by its own result. A required check with no report is pending.
- With no required check, every check counts, including a check suite that has not reported. A refused check-suites read keeps the checks pending.

## Verified

- `github.test.ts` covers paging over three pages, a gate needing two jobs, a refused suites read and the workflow cache.
- `agentmerge-watch.test.ts` covers each classification case.
- The sdk, server and computer suites pass.

## Departures from the plan

- none.

## Left for later

- none.
