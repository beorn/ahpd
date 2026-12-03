---
title: A SendMessage call links its agent's chat
status: done
depends: [task-02-a-resumed-run-is-a-turn-in-its-chat.md]
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/stream.ts#L688-L689](../../../../packages/agent-claude/src/session/stream.ts#L688-L689) - how an `Agent` call's result carries its link"
  - "[code://packages/agent-claude/src/session/workers.ts#L783-L800](../../../../packages/agent-claude/src/session/workers.ts#L783-L800) - `subagentBlock`, the `subagent` content a call shows"
  - "[code://packages/agent-claude/src/session/query.ts#L1261](../../../../packages/agent-claude/src/session/query.ts#L1261) - the second place a call's result takes that block"
  - "[code://packages/agent-claude/src/transcript.ts#L531-L592](../../../../packages/agent-claude/src/transcript.ts#L531-L592) - `subagentsBySdk`, which knows which agent id each `Agent` call claimed"
---

## Objective

The lead's `SendMessage` call shows the same `subagent` content as the `Agent` call of the agent it names.
A click on it opens the agent's chat, live and restored.

## Files

- `UPDATE: packages/agent-claude/src/session/stream.ts` - a `SendMessage` call's result carries the agent's `subagent` block.
- `UPDATE: packages/agent-claude/src/session/query.ts:1261` - the same, where that path completes a call.
- `UPDATE: packages/agent-claude/src/transcript.ts:531-592` - a restored `SendMessage` call gets the block of the agent its `to` names.
- `UPDATE: packages/agent-claude/test/agent-claude-resumed-subagent.test.ts` - the cases in *Validation*.

## Steps

1. Write the cases in *Validation* first, and see them fail.
2. Map an agent id to its first call through `taskInfo`.
3. On a `SendMessage` call's result, add `subagentBlock` of that call to the content.
4. In `subagentsBySdk`, keep the agent id each `Agent` call claimed.
5. Add the same block to each restored `SendMessage` call whose `to` names a claimed agent id.
6. Leave a `SendMessage` to an unknown agent as it is.

## Validation

- Replaying `claude-subagent-resumed.jsonl`, the `SendMessage` call's content has a `subagent` block with the worker chat's URI.
- Replaying `claude-subagent-queued-midrun.jsonl`, the `SendMessage` call has the same block.
- A restored lead turn with a `SendMessage` call has the block.
- `pnpm test packages/agent-claude` passes.

## Resume

Done on 2026-12-02.
`subagentBlock` keeps each block, because a finished spawn's record is gone by the time a `SendMessage` result comes.
The restored link needed the host: `RestoredSubagent.resumedBy` names the calls, and `linkedTurns` links them.
`query.ts` at line 1261 needed no change: it draws a call's progress, and a `SendMessage` call shows none.
