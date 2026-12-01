---
title: A queued message waits for the agent
status: implemented
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/sleep.ts#L430-L438](../../../../packages/sdk/src/host/sleep.ts#L430-L438) - the cancel on a person's message"
  - "[code://packages/sdk/src/host/queuedrain.ts](../../../../packages/sdk/src/host/queuedrain.ts) - the drain that starts a pending message"
---

## Objective

Under `agentOffSessions: 'finish'`, a session whose agent is off sleeps once its running turn ends. A message queued meanwhile stays pending, and runs once the agent is on and the session wakes.

## Files

- `UPDATE: packages/sdk/src/host/sleep.ts:437` - a person's message no longer removes the session from `afterTurn`.
- `UPDATE: packages/sdk/src/host/queuedrain.ts` - the drain starts no pending message on a session whose agent is off.
- `UPDATE: packages/server/src/config.ts:386-392` - say that a queued message waits until the agent is on.
- `UPDATE: packages/sdk/test/` - the agent-off sleep suite; find it with `rg -ln "sleepAfterTurn\|agentOffSessions" packages/sdk/test`.

## Steps

1. Remove the `afterTurn.delete(uri)` at `sleep.ts:437`; keep `agentTurnedOn` as the only cancel.
2. In the drain, skip a session whose provider `agentRefusal` refuses, and leave its pending messages as they are.
3. Check that a sleeping session keeps its pending messages, and that a wake drains them.
4. Correct the `agentOffSessions` comment and the docs page that describes it.

## Validation

- Under `finish`, a message queued during the running turn is pending when the session sleeps.
- After `agentTurnedOn` and a wake, the message runs as a turn.
- Under `sleep`, the behaviour stays as before.
- The suite passes with `node tools/test-run.mjs <the suite>`.

## Resume

- Built. `stirred` no longer drops the deferred sleep on a person's message, and `wake` no longer drops it either, so `agentTurnedOn` is the only cancel.
- The drain's `tryConsume` starts nothing on a chat whose provider `agentRefusal` refuses.
- `agentTurnedOn` calls `runQueues`, which drains each chat with a pending message on a session on the agent. It wakes a sleeping session first. The agents channel now tells `turnedOn` after the fold, so the host serves the agent at the wake.
- A record resumed from paused is told `turnedOn` too, so its queues run the same way.
- Tests: `packages/sdk/test/session-sleep.test.ts`, four cases under `finish`. `packages/sdk/test/agents-channel.test.ts`, one case under `sleep`, one under `finish` and one for pause and resume.
