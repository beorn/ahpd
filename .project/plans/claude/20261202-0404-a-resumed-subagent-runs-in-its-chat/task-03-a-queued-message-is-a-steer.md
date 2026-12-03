---
title: A queued message is a steer in its turn
status: done
depends: []
layer: "agent-claude"
refs:
  - "[code://packages/sdk/src/sessions/steer.ts#L14-L18](../../../../packages/sdk/src/sessions/steer.ts#L14-L18) - `steerPart`"
  - "[code://packages/agent-claude/src/session/query.ts#L1176-L1189](../../../../packages/agent-claude/src/session/query.ts#L1176-L1189) - the lead's live steer part, the pattern to copy"
  - "[code://packages/agent-claude/src/transcript.ts#L790-L794](../../../../packages/agent-claude/src/transcript.ts#L790-L794) - the lead's restored steer part"
  - "[code://packages/agent-claude/src/transcript.ts#L531-L592](../../../../packages/agent-claude/src/transcript.ts#L531-L592) - `subagentsBySdk`, which builds a worker's turns from its file"
  - "[code://packages/agent-claude/src/session/stream.ts#L688-L689](../../../../packages/agent-claude/src/session/stream.ts#L688-L689) - where a call's result is read"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-queued-midrun.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-queued-midrun.jsonl) - frames for a message read mid-run"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-queued-midrun-transcript.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-queued-midrun-transcript.jsonl) - the agent's file, with a `queued_command` attachment"
---

## Objective

A message the lead sends to a running agent shows as a steer part in the agent's running turn.
Live, it is added when the `SendMessage` result says it was queued; restored, it comes from the file's `queued_command` attachment.

## Files

- `UPDATE: packages/agent-claude/src/session/stream.ts` - on a `SendMessage` result that says "queued", add a steer part to the agent's running turn.
- `UPDATE: packages/agent-claude/src/session/workers.ts` - find a running worker's scope by its agent id.
- `UPDATE: packages/agent-claude/src/transcript.ts:531-592` - read a `queued_command` attachment in a worker's file as a steer part in the open turn.
- `CREATE: packages/agent-claude/test/agent-claude-queued-steer.test.ts` - the cases in *Validation*.

## Steps

1. Write the cases in *Validation* first, and see them fail.
2. Find the worker scope for a task id through `taskInfo` and `scopes`.
3. On a `SendMessage` call's result, read `to` from the call's input and "queued" from the result.
4. When the agent's scope has an open turn, add `steerPart` with the call id and the message.
5. Leave the part out when the agent has no open turn, because task 02 opens a turn for that message.
6. Check that `subagentsBySdk` reads `attachment` entries from the agent's file.
7. Add a `queued_command` attachment as `steerPart` with the entry's `uuid` and `prompt`, in the open turn.

## Validation

- Replay `claude-subagent-queued-midrun.jsonl`, and expect one turn in the worker chat.
- Expect a steer part "Also say the word extra when you reply." after the `ls /` call.
- Restoring from `claude-subagent-queued-midrun-transcript.jsonl` gives one turn with the same steer part.
- A `SendMessage` to an agent with no open turn adds no steer part.
- `pnpm test packages/agent-claude` passes.

## Resume

Done on 2026-12-02.
The steer is drawn when the `SendMessage` result names no `resumedAgentId`, which tells a queued message from a resume.
The lead's own file also holds `queued_command` attachments, for task notifications, so only one whose `origin.kind` is `coordinator` reads back as a steer.
