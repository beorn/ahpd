---
title: ACP sessions fill the usage keys their agents report
status: done
depends: [task-01-a-session-reads-its-account-plan.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/mapping.ts#L597-L608](../../../../packages/agent-acp/src/mapping.ts#L597-L608) - `usage_update`, the one usage an ACP agent sends today"
  - "[code://packages/agent-acp/src/presets.ts#L410](../../../../packages/agent-acp/src/presets.ts#L410) - the shipped rows, each an agent to check"
  - "[code://packages/agent-claude/src/session/query.ts#L1106-L1130](../../../../packages/agent-claude/src/session/query.ts#L1106-L1130) - the usage keys a Claude session fills, the list to compare with"
---

## Objective

A research note says which usage facts each shipped ACP agent reports, and where.
An ACP session fills each Claude usage key that its agent reports, such as a context breakdown.

## Files

- `CREATE: .project/research/usage-keys-of-acp-agents.md` - for each shipped row, what it reports beyond `usage_update`, at a named version.
- `UPDATE: packages/agent-acp/src/mapping.ts:597-608` - map each fact found to its Claude usage key.
- `UPDATE: packages/agent-acp/test/acp-account-plan.test.ts` - a case for each key filled.

## Steps

1. List the usage keys a Claude session fills, from `usageMeta` and the turn's usage `_meta`.
2. For each shipped row, read its ACP notifications, its `_meta` and its usage commands at a named version.
3. Write the research note, one row for each agent and key, with a link for each fact.
4. Stop and ask Softov which keys to fill when a fact has no clear Claude key.
5. Map each fact found to its key in `mapping.ts`.
6. Write a case for each key filled.

## Validation

- The research note names a version and a link for each fact.
- `packages/agent-acp/test/acp-account-plan.test.ts`: each key filled appears in the turn's usage `_meta`.
- `node tools/test-run.mjs packages/agent-acp` passes.

## Resume

