---
title: A resumed subagent runs in its chat
domain: claude
status: built
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L781-L898](../../../../packages/sdk/src/host/spawn.ts#L781-L898) - `openSubagent` opens one turn per worker chat, and `end` closes it once through `endedWorkers`"
  - "[code://packages/sdk/src/types/session.ts#L54-L97](../../../../packages/sdk/src/types/session.ts#L54-L97) - `SubagentRequest` and `SubagentChat`, the seam a backend opens a worker chat through"
  - "[code://packages/agent-claude/src/session/workers.ts#L250-L295](../../../../packages/agent-claude/src/session/workers.ts#L250-L295) - `scopeFor` gives a completed call a chat that writes nowhere"
  - "[code://packages/agent-claude/src/session/workers.ts#L560-L582](../../../../packages/agent-claude/src/session/workers.ts#L560-L582) - `workerChatOf` and `subagentWork`, the chat a background row points at"
  - "[code://packages/agent-claude/src/session/workers.ts#L660-L678](../../../../packages/agent-claude/src/session/workers.ts#L660-L678) - `noteTask`, which replaces a task's call on every `task_started`"
  - "[code://packages/agent-claude/src/session/workers.ts#L761-L780](../../../../packages/agent-claude/src/session/workers.ts#L761-L780) - `endSubagent`, which marks a call completed and forgets its scope"
  - "[code://packages/agent-claude/src/session/query.ts#L1282-L1298](../../../../packages/agent-claude/src/session/query.ts#L1282-L1298) - where `task_started` is read"
  - "[code://packages/agent-claude/src/session/query.ts#L1321-L1330](../../../../packages/agent-claude/src/session/query.ts#L1321-L1330) - where `task_notification` ends a worker, by the call it names"
  - "[code://packages/agent-claude/src/session/query.ts#L1176-L1189](../../../../packages/agent-claude/src/session/query.ts#L1176-L1189) - the lead's live steer part, the pattern task 03 copies"
  - "[code://packages/agent-claude/src/transcript.ts#L531-L592](../../../../packages/agent-claude/src/transcript.ts#L531-L592) - `subagentsBySdk`, which restores a worker chat from the agent's whole file"
  - "[code://packages/agent-claude/src/transcript.ts#L790-L794](../../../../packages/agent-claude/src/transcript.ts#L790-L794) - the lead's restored steer part, from an `isQueuedCommand` frame"
  - "[code://packages/agent-claude/src/session/stream.ts#L688-L689](../../../../packages/agent-claude/src/session/stream.ts#L688-L689) - how an `Agent` call's result carries its link to the worker chat"
  - "[code://packages/sdk/src/sessions/steer.ts#L14-L18](../../../../packages/sdk/src/sessions/steer.ts#L14-L18) - `steerPart`, the part a steer is drawn as"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-resumed.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-resumed.jsonl) - frames: an agent finishes, then `SendMessage` resumes it"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-resumed-transcript.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-resumed-transcript.jsonl) - that agent's own file, with the resume as a user entry"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-queued-after-end.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-queued-after-end.jsonl) - frames: a message queued to a running agent that ends before it reads it"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-queued-midrun.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-queued-midrun.jsonl) - frames: a message the agent reads mid-run, with no frame of its own"
  - "[code://packages/agent-claude/test/fixtures/claude-subagent-queued-midrun-transcript.jsonl](../../../../packages/agent-claude/test/fixtures/claude-subagent-queued-midrun-transcript.jsonl) - that agent's own file, with the message as a `queued_command` attachment"
  - "[code://packages/agent-claude/test/agent-claude-background-work.test.ts](../../../../packages/agent-claude/test/agent-claude-background-work.test.ts) - the tests that replay `claude-subagent-background.jsonl`, the harness tasks 02 to 04 copy"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeSubagentSignals.ts#L101-L132 - VS Code removes a spawn on `task_notification`, so it has the same gap
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentSideEffects.ts#L840-L856 - VS Code drops a later message "for inactive subagent"
---

## Goal

A lead agent can send more work to a subagent with `SendMessage`, and the person sees that work in the subagent's chat.
Today the work shows nowhere, and the subagent's row in the chat list opens nothing.
After this plan, each run of a subagent is a turn in its one chat.
A message the subagent reads mid-run is a steer in its running turn.
The lead's `SendMessage` call opens the chat, as its `Agent` call does.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "recordSpawn" packages/agent-claude/src` - only a `Task` or `Agent` call records a spawn, in `stream.ts` and `asking.ts`.
- `rg "endedWorkers" packages/sdk/src` - `spawn.ts` adds a chat on `end`, and `lifecycle.ts` removes it with its session.
- `rg "SendMessage|task_started" src/vs/platform/agentHost/node/claude` in VS Code at `9f04a0193e28` - no handling of a resume.
- Three captures with Haiku at SDK 0.3.325, saved as the fixtures in `refs`.

### What the CLI sends

| Case | `task_started` | The agent's messages | The agent's file |
|---|---|---|---|
| `SendMessage` to a finished agent | same `task_id`, new `run_id`, `tool_use_id` is the `SendMessage` call, `prompt` is the message | under the `Agent` call | a user entry: "The coordinator sent a message while you were working: ..." |
| A message queued to a running agent that ends before it reads it | same `task_id`, new `run_id`, `tool_use_id` is the `Agent` call, `prompt` is the message | under the `Agent` call | not captured |
| A message the agent reads mid-run | none | under the `Agent` call, in the same run | an `attachment` of type `queued_command` |

In the third case, the lead's `SendMessage` result says "Message queued for delivery to `<agent id>` at its next tool round".

### Runtime path

```
task_started (same task_id, new run_id) -> noteTask -> the worker's scope -> SubagentChat.next(prompt) -> chat/turnStarted on the worker chat
the agent's messages (parent = Agent call) -> scopeFor -> the scope's new turn -> chat actions on the worker chat
task_notification (that run_id) -> endSubagent -> chat/turnComplete -> the row leaves the list
SendMessage result "queued" -> the running worker's scope -> steerPart in its turn
```

### Gaps

- The `subagent` seam has no second turn on a worker chat.
- `noteTask` keeps no tie from a task id to the worker it ran first.
- `endSubagent` forgets a worker for good, so a later run of it has no scope.
- `subagentsBySdk` reads no `queued_command` attachment.
- A `SendMessage` call carries no link to the agent's chat.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Each resume of a finished agent is a new turn in the agent's existing chat, through a second turn on the host's `subagent` seam. | User, 2026-12-01: chose "Write a plan" for "each resume becomes a new turn in the agent's existing chat". | 01, 02 |
| The lead's `SendMessage` call links to the agent's chat, live and restored. | User, 2026-12-01: "Link it". | 04 |
| The plan covers a message sent to an agent that is still running. | User, 2026-12-01: "Cover it too". | 02, 03 |
| A message the agent reads mid-run is a steer part in its running turn: live from the `SendMessage` result, restored from the `queued_command` attachment. | User, 2026-12-02: "A steer in its turn". | 03 |
| A later `task_started` for a subagent task whose worker has completed is a new run, whichever call it names. | `(defaulted: the fixtures show both the SendMessage call and the Agent call in that field)` | 02 |
| A run's turn ends on the task's next terminal `task_notification`, found by task id and not by the call it names. | `(defaulted: the first fixture's last notification names the SendMessage call)` | 02 |
| The frames of a message no stream drew place their blocks after the ones the earlier frames placed. | `(defaulted: the CLI streams nothing for a subagent and writes each block at index 0, so its answer was dropped after its thinking)` | 02 |
| The nested proxy opens the outer chat's next turn when an inner worker starts one. | `(defaulted: a Claude session in a computer runs through the proxy)` | 01 |
| A `SendMessage` result with no `resumedAgentId` queued its message, and only that one draws a steer. | `(defaulted: a resume's own turn already shows the message)` | 03 |
| `RestoredSubagent.resumedBy` names the restored calls that ran a worker again, and the host links them. | `(defaulted: the host, not the backend, links a restored call)` | 04 |
| A live resumed turn's message is `task_started`'s `prompt`; a restored one is the file's text, with the CLI's own words around it. | `(defaulted: ahpd does not parse the CLI's wording)` | 02 |
| A live mid-run steer is named by the `SendMessage` call id; a restored one by the attachment's `uuid`. | `(defaulted: a restored chat replaces the live one, so the ids need not match)` | 03 |

## Proposed architecture

- **Data flow** - The CLI's task frames and the lead's `SendMessage` call become turns and steer parts on the worker chat the `Agent` call opened.
- **Event flow** - `task_started` opens a turn, the agent's messages fill it, `task_notification` ends it; a `SendMessage` result adds a steer.
- **State flow** - `TaskInfo` keeps the task's first call and its run. A worker's scope stays after its turn ends, for a later run.
- **Layer responsibilities** - sdk: a worker chat takes another turn · agent-claude: finds a run, routes the agent's messages, draws the steer and the link.
- **Source-of-truth files** - [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) · [`code://packages/agent-claude/src/session/workers.ts`](../../../../packages/agent-claude/src/session/workers.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-worker-chat-takes-another-turn](task-01-a-worker-chat-takes-another-turn.md) | done | - |
| [02 - a-resumed-run-is-a-turn-in-its-chat](task-02-a-resumed-run-is-a-turn-in-its-chat.md) | done | 01 |
| [03 - a-queued-message-is-a-steer](task-03-a-queued-message-is-a-steer.md) | done | - |
| [04 - sendmessage-links-its-agents-chat](task-04-sendmessage-links-its-agents-chat.md) | done | 02 |

## Risks and tradeoffs

- A live mid-run steer can show one tool call early, because no frame says when the agent read it - the user chose this on 2026-12-02.
- A live resumed turn and its restored copy say the message in different words - accepted, so ahpd does not depend on the CLI's wording.
- The CLI's frames for a resume are not documented - the fixtures pin them, and a change in a later SDK fails those tests.

## Resume state

- **Done so far:** tasks 01 to 04, on 2026-12-02; see [implemented.md](implemented.md).
- **Next action:** none; the work is in the working tree, not committed.
- **Open questions:** none.
- **Watch out for:** a worker chat restored after a daemon restart is not in `subagents`, so it takes no new turn; see [deferred.md](deferred.md).

## Final verification checklist

- [ ] A `SendMessage` to a finished agent opens a new turn in the agent's chat, and its row opens that chat.
- [ ] A message queued to an agent that ends first opens a new turn the same way.
- [ ] A message read mid-run shows as a steer part in the running turn, live and restored.
- [ ] The lead's `SendMessage` call opens the agent's chat, live and restored.
- [ ] `pnpm test` passes for `packages/sdk` and `packages/agent-claude`.
