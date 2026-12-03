---
title: A resumed subagent runs in its chat - implemented
date: 2026-12-02
refs:
  - git://3f3f4f80a - the commit the work was built on, not yet committed
  - "[code://packages/sdk/src/host/spawn.ts#L865-L926](../../../../packages/sdk/src/host/spawn.ts#L865-L926)"
  - "[code://packages/agent-claude/src/session/workers.ts#L718-L757](../../../../packages/agent-claude/src/session/workers.ts#L718-L757)"
---

A lead agent's `SendMessage` to a subagent now shows in the subagent's chat.
A run of a finished agent is the next turn of its one chat, and its row in the chat list opens that chat.
A message the agent reads mid-run is a steer in its running turn.
The lead's `SendMessage` call links the agent's chat, live and after a restart.
A subagent that thinks before it answers now shows its answer.

## What was built

- [`code://packages/sdk/src/types/session.ts#L97-L108`](../../../../packages/sdk/src/types/session.ts#L97-L108) - `SubagentChat.next(prompt)`, optional, which opens a worker chat's next turn.
- [`code://packages/sdk/src/host/spawn.ts#L865-L926`](../../../../packages/sdk/src/host/spawn.ts#L865-L926) - `workerTurn`, one handle per turn; `next` gives the record a new turn, and `end` ends only its own turn.
- [`code://packages/sdk/src/sessions/nested.ts#L891-L913`](../../../../packages/sdk/src/sessions/nested.ts#L891-L913) - the nested proxy opens the outer chat's next turn when an inner worker starts one.
- [`code://packages/sdk/src/types/agent.ts#L858-L863`](../../../../packages/sdk/src/types/agent.ts#L858-L863) - `RestoredSubagent.resumedBy`, the restored calls that ran a worker again.
- [`code://packages/sdk/src/host/history.ts#L141-L148`](../../../../packages/sdk/src/host/history.ts#L141-L148) - `linkedTurns` links those calls to the worker's chat.
- [`code://packages/agent-claude/src/session/workers.ts#L718-L757`](../../../../packages/agent-claude/src/session/workers.ts#L718-L757) - `resumeRun`, which opens the next turn for a later run of a subagent task; `agentOfTask` keeps each task's first call.
- [`code://packages/agent-claude/src/session/workers.ts#L582-L620`](../../../../packages/agent-claude/src/session/workers.ts#L582-L620) - a row's chat comes from the task's first call.
- [`code://packages/agent-claude/src/session/workers.ts#L862-L891`](../../../../packages/agent-claude/src/session/workers.ts#L862-L891) - `subagentBlock` keeps each block, and `agentBlock` finds it by agent id.
- [`code://packages/agent-claude/src/session/query.ts#L1282-L1330`](../../../../packages/agent-claude/src/session/query.ts#L1282-L1330) - `task_started` and `task_notification` go through the task's first call.
- [`code://packages/agent-claude/src/session/stream.ts#L54-L95`](../../../../packages/agent-claude/src/session/stream.ts#L54-L95) - `steerWorker`, and the block order of a message no stream drew.
- [`code://packages/agent-claude/src/transcript.ts#L490-L516`](../../../../packages/agent-claude/src/transcript.ts#L490-L516) - `withResumes`, which names each restored worker's `SendMessage` calls.
- [`code://packages/agent-claude/src/transcript.ts#L712-L726`](../../../../packages/agent-claude/src/transcript.ts#L712-L726) - a coordinator's `queued_command` attachment reads back as a steer.
- [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - the plugin docs say what `next` does.

## Verified

- `packages/sdk/test/subagent-chat.test.ts` - a new case: a second turn opens, the old handle ends nothing, and both turns end complete.
- `packages/sdk/test/nested-proxy.test.ts` - a new case: an inner worker run again opens the outer chat's next turn.
- `packages/sdk/test/host-snapshots.test.ts` - a new case: a restored `SendMessage` call links the worker's chat.
- `packages/agent-claude/test/agent-claude-resumed-subagent.test.ts` - six cases over the three captures.
  They cover both resume shapes, a host with no `next`, the mid-run steer, no steer on a resume, and the `SendMessage` link.
- `packages/agent-claude/test/agent-claude-resumed-restore.test.ts` - three cases: a run again restores as a second turn, a mid-run message restores as a steer, and `resumedBy`.
- `pnpm typecheck` passes.
- All 380 test files of `packages/sdk` and `packages/agent-claude` pass.

## Departures from the plan

- A new run is found by the task's worker having completed, not by `run_id`. A repeated `task_started` while the worker runs opens nothing either way, and the check does not need a field the CLI may leave out.
- A run's turn ends on the task's next terminal `task_notification`, found by task id, not by matching its `run_id`.
- Task 02 also fixed a subagent's answer being dropped after its thinking. The CLI writes each block of a subagent's message as its own frame at index 0, and streams nothing for it.
  So the answer took the thinking part's key.
- Task 01 also changed the nested proxy, which ignored everything after a worker's first turn ended.
- Task 04 added `resumedBy` to `RestoredSubagent`, because the host, not the backend, links a restored call.
- The steer is drawn when the `SendMessage` result names no `resumedAgentId`, which is what tells a queued message from a resume.

## Left for later

- A resume of an agent from before a daemon restart, and a queued message drawn in a run that never read it - see [deferred.md](deferred.md).
