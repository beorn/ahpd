---
title: A preempt keeps the turn open
status: done
depends: [task-01-the-steer-is-captured-on-2-1-325.md]
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/query.ts#L1466-L1530](../../../../packages/agent-claude/src/session/query.ts#L1466-L1530) - where a `result` ends or fails the turn"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeSdkPipeline.ts#L729-L746 - the turn closes only when the queue is drained
---

## Objective

A `result` that names the running turn's prompt keeps the turn open while a steer of that turn waits. Nothing is shown for it.

## Files

- `UPDATE: packages/agent-claude/src/session/query.ts:1466-1530` - a result during a steering preempt ends nothing.
- `UPDATE: packages/agent-claude/test/agent-claude-late-steer.test.ts` - the case from the task 01 capture at the first text delta.
- `UPDATE: .project/specs/agent-backends.md` - the steering section says a preempt keeps the turn open.

## Steps

1. Read the task 01 capture at the first text delta.
2. Keep the turn open when a result names its prompt while a yielded steer of that turn waits.
3. Show nothing for it, as Softov answered: `chat/error` ends the turn in AHP, so the error cannot be raised inside an open turn.
4. End the turn at the result that names the steer.
5. Correct the steering section of the spec.

## Validation

- The case from the capture: the turn stays open past the abort, and ends at the steer's result.
- The case shows no error for the abort, and any other error result still fails the turn.
- The late-steer cases on 2.1.301 still pass.

## Resume

On 2026-12-03, from `claude-steer-message-start-2-1-325.jsonl`: an `error_during_execution` result with `terminal_reason: aborted_streaming` that names the running turn's prompt, while a steer of that turn is yielded or waiting, sets no failure and ends nothing, as the `success` preempt does. The turn ends at the steer's result. Any other error still fails the turn, which a case checks. Both cases fail with the change put back. The spec's steering section says so.
