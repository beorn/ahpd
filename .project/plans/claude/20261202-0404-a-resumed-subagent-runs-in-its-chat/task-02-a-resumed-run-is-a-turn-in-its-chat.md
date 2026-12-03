---
title: A resumed run is a turn in its chat
status: done
depends: [task-01-a-worker-chat-takes-another-turn.md]
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/workers.ts#L51-L65](../../../../packages/agent-claude/src/session/workers.ts#L51-L65) - `TaskInfo`, which gains the task's first call and its run"
  - "[code://packages/agent-claude/src/session/workers.ts#L250-L295](../../../../packages/agent-claude/src/session/workers.ts#L250-L295) - `scopeFor`, which drops a completed call's messages"
  - "[code://packages/agent-claude/src/session/workers.ts#L560-L582](../../../../packages/agent-claude/src/session/workers.ts#L560-L582) - `workerChatOf` and `subagentWork`, the row's chat"
  - "[code://packages/agent-claude/src/session/workers.ts#L660-L678](../../../../packages/agent-claude/src/session/workers.ts#L660-L678) - `noteTask`"
  - "[code://packages/agent-claude/src/session/workers.ts#L761-L780](../../../../packages/agent-claude/src/session/workers.ts#L761-L780) - `endSubagent`"
  - "[code://packages/agent-claude/src/session/query.ts#L1282-L1298](../../../../packages/agent-claude/src/session/query.ts#L1282-L1298) - where `task_started` is read"
  - "[code://packages/agent-claude/src/session/query.ts#L1321-L1330](../../../../packages/agent-claude/src/session/query.ts#L1321-L1330) - where `task_notification` ends a worker"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-resumed.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-resumed.jsonl) - a resume whose `task_started` names the `SendMessage` call"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-queued-after-end.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-queued-after-end.jsonl) - a resume whose `task_started` names the `Agent` call"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-resumed-transcript.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-resumed-transcript.jsonl) - the agent's file, for the restore case"
---

## Objective

A `task_started` with a new `run_id` for a task already seen opens a new turn in the worker chat of the task's first call.
The agent's messages fill that turn, its row opens that chat, and the `task_notification` with that `run_id` ends it.

## Files

- `UPDATE: packages/agent-claude/src/session/workers.ts:51-65` - `TaskInfo` keeps `agentCall`, the task's first call, and `runId`.
- `UPDATE: packages/agent-claude/src/session/workers.ts:660-678` - `noteTask` keeps `agentCall` and finds a new run.
- `UPDATE: packages/agent-claude/src/session/workers.ts:560-582` - a row's chat comes from `agentCall`.
- `UPDATE: packages/agent-claude/src/session/workers.ts:761-780` - `endSubagent` keeps what a later run needs.
- `UPDATE: packages/agent-claude/src/session/query.ts:1282-1330` - `task_started` and `task_notification` go through the task id for a resumed run.
- `CREATE: packages/agent-claude/test/agent-claude-resumed-subagent.test.ts` - the cases in *Validation*.

## Steps

1. Read `agent-claude-background-work.test.ts` and copy how it replays a fixture frame by frame.
2. Write the live cases in *Validation* first, and see them fail.
3. Add `agentCall` and `runId` to `TaskInfo`.
4. In `noteTask`, keep `agentCall` from the first `task_started` of a task id.
5. In `noteTask`, treat a `task_started` whose `run_id` differs from the stored one as a new run.
6. For a new run, remove `agentCall` from `completed`, and keep its scope and spawn record.
7. For a new run, call `next(prompt)` on the scope's chat, and give the scope that turn and empty parts.
8. Make `subagentWork` read the row's chat from `agentCall`.
9. In `query.ts`, end a run's turn on the `task_notification` with its `run_id`, found by `task_id`.
10. Make `endSubagent` keep the scope and the chat a later run needs, and still forget the turn's open parts.
11. Check a stop of a resumed run, which `turns.ts` ends by its scope's parent.
12. Run the restore case on the resumed agent's file, and check it reads two turns.

## Validation

- Replay `claude-subagent-resumed.jsonl`, and expect one worker chat with two turns.
- Expect the first turn to answer "hi" and the second to answer "bye".
- In that replay, expect the background row to point at the worker chat during the second run.
- Expect the row to leave when the second run ends.
- Replay `claude-subagent-queued-after-end.jsonl`, and expect one worker chat with two turns.
- Expect "Also say the word extra when you reply." to open the second turn.
- Restoring from `claude-subagent-resumed-transcript.jsonl` gives two turns, the second with the CLI's own text.
- `pnpm test packages/agent-claude` passes.

## Resume

Done on 2026-12-02.
A new run is found by the task's worker having completed, not by `run_id`, and its turn ends on the task's next terminal notification.
The live cases found a separate defect: a subagent's answer was dropped after its thinking.
The CLI writes each block of a subagent's message as its own frame at index 0, and streams nothing for it.
`stream.ts` now places the blocks of a message no stream drew in order.
The restore needed no change: `buildTurns` already opens a turn on the CLI's user entry for a resume.
