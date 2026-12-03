---
title: A Claude steer reaches its turn
domain: claude
status: active
priority: high
created: 2026-12-03
revalidated: 2026-12-03
changes:
  - specs/agent-backends.md
refs:
  - git://5016f6098 - the last commit that holds the problem "a Claude steer during the first stream ends the turn on the host"
  - file:///github/ahpd/.project/problems/a-claude-steering-message-waits-past-the-turns-tool-calls.md - the problem "a Claude steering message waits in the queue past the turn's tool calls", untracked in Softov's checkout
  - "[code://packages/sdk/src/host/queuedrain.ts#L193-L290](../../../../packages/sdk/src/host/queuedrain.ts#L193-L290) - `handSteering`: the host hands the pending steer to the backend, and again on the turn's next action when the backend declines it"
  - "[code://packages/agent-claude/src/session/turns.ts#L484-L501](../../../../packages/agent-claude/src/session/turns.ts#L484-L501) - `sendSteeringMessage` declines a steer until `prompt.turn` names the active turn, then pushes it with `priority: 'now'`"
  - "[code://packages/agent-claude/src/session/query.ts#L1466-L1530](../../../../packages/agent-claude/src/session/query.ts#L1466-L1530) - a `result`: `error_during_execution` fails the running turn, and a result about ended turns ends none"
  - "[code://packages/agent-claude/test/agent-claude-late-steer.test.ts](../../../../packages/agent-claude/test/agent-claude-late-steer.test.ts) - the steering cases and their captures, made on CLI 2.1.301"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeSdkPipeline.ts#L729-L746 - VS Code closes the turn only when the prompt queue is drained, so a result during a steering preempt closes nothing
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeMapSessionEvents.ts#L526-L547 - VS Code's mapper raises an `error_during_execution` result as a chat error
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/CONTEXT.md#L1475-L1495 - `priority: 'now'` aborts the request in flight and runs the message next
---

## Goal

A steering message sent to a running Claude turn reaches that turn, as it did in 0.15.
Today the message waits in the queue until the turn ends, as a queued message would.
A steer that arrives while the turn's first answer streams no longer ends the turn on the host while the CLI goes on.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `origin/main` on 2026-12-03.

### Searches performed

- `git log v0.15.0..origin/main -- packages/agent-claude/src/session/turns.ts packages/sdk/src/host/queuedrain.ts` - eight changes: `f51662c0c`, `5bafc4a5b`, `bb6f3d4e6`, `4ddd8a067` and `e393eff32` are in 0.16.0; `d7f9b0959` (#580), `6043a3e1c` (#588) and `6147f09ae` (#601) came after it.
- The decline check in `sendSteeringMessage` and the relay gate in `handSteering` read the same in 0.15.0.
- The standing check #588 added gates only a message a hub relayed; a local steer is handed on at once.

### Runtime path

```
client chat/pendingMessageSet steering -> queuedrain handSteering -> session.sendSteeringMessage
  -> declined (false) until prompt.turn names the active turn -> handed again on the turn's next action
  -> accepted -> CLI input, priority 'now' -> CLI aborts the request in flight -> result error_during_execution (aborted_streaming)
  -> query.ts fails the running turn -> the CLI runs the steer -> the host holds no turn for it
```

### Gaps

- No case covers a steer on the bundled CLI 2.1.325. The captures are from 2.1.301, where a steer at the first text delta caused no abort.
- The change since 0.15 that keeps a steer from reaching its turn is not found by reading.
- An `error_during_execution` result that names the running turn's prompt fails the turn even while its steer is with the CLI.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Plan both steering problems now | Softov, 2026-12-02: "yes. be planned now" | 01, 02, 03 |
| The reviewer runs the captures with the bundled CLI on `haiku` | Softov, 2026-12-02: "You ran those captures" | 01 |
| Steering worked in 0.15, so the waiting is a regression to find and undo | Softov, 2026-12-02: "steer was working on the past 0.15 ... now steer keep the message like a queued, it wait for the turn for finish" | 02 |
| An `error_during_execution` result with `terminal_reason: aborted_streaming` that names the running turn's prompt, while a steer of that turn is with the CLI, ends nothing and shows nothing, as the `success` preempt does; any other error still fails the turn | Softov, 2026-12-02: "Show nothing", after he withdrew "Same as VS Code" on learning `chat/error` ends the turn in AHP | 03 |
| The regression is found with a failing case first, then by bisecting `v0.15.0..origin/main` | (defaulted: reading the two files did not find it) | 02 |

## Proposed architecture

- **Event flow** - the host's handoff and the backend's decline stay as they are unless task 02 finds the regression there. A `result` that names the running turn's prompt ends nothing while a steer of that turn waits.
- **Layer responsibilities** - sdk: hands a pending steer on · agent-claude: takes it into the running turn, and keeps the turn open through a preempt.
- **Source-of-truth files** - [`code://packages/agent-claude/src/session/query.ts`](../../../../packages/agent-claude/src/session/query.ts), [`code://packages/agent-claude/src/session/turns.ts`](../../../../packages/agent-claude/src/session/turns.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - The steer is captured on CLI 2.1.325](task-01-the-steer-is-captured-on-2-1-325.md) | done | - |
| [02 - A steer reaches the running turn](task-02-a-steer-reaches-the-running-turn.md) | done | 01 |
| [03 - A preempt keeps the turn open](task-03-a-preempt-keeps-the-turn-open.md) | done | 01 |

## Risks and tradeoffs

- The regression may sit in a change of 2026-12-02 to the queue - task 02 bisects first, so the fix undoes the cause.
- Raising the preempt's error, as VS Code does, still shows an error line for a steer that worked - Softov chose to match the reference.

## Resume state

- **Done so far:** tasks 01, 02 and 03, on 2026-12-03. The steer reached the CLI at once on every capture, so the host's handoff and the decline were not the cause. Two causes were found and fixed in `query.ts`: a result that names no prompt, from a CLI that names the others (a background task's notification), ended the host's turn and left every later steer declined; and the `error_during_execution` abort of a steer sent before the model wrote anything failed the turn. No bisect was run, since no case failed on the steer path itself.
- **Next action:** the final verification checklist, and the reviewer's run of the bundled CLI.
- **Open questions:** none.
- **Watch out for:** Softov's development daemon runs uncommitted changes to `packages/agent-claude/src/session/query.ts` and `stream.ts`; the change here to `query.ts` has to be merged with them.

## Final verification checklist

- [ ] A steer at a tool call of a running turn is folded into that turn.
- [ ] A steer during the first answer keeps the turn open, and the turn ends at the result that names the steer.
- [ ] The late-steer cases on CLI 2.1.301 still pass.
- [ ] `node tools/test-run.mjs packages/agent-claude` and `packages/sdk` pass.
