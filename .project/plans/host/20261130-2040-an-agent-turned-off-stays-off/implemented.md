---
title: An agent turned off stays off - implemented
date: 2026-11-30
refs:
  - git://851cec97d
  - "[code://packages/sdk/src/host/sleep.ts](../../../../packages/sdk/src/host/sleep.ts)"
  - "[code://packages/sdk/src/host/queuedrain.ts](../../../../packages/sdk/src/host/queuedrain.ts)"
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts)"
  - "[code://packages/sdk/test/session-sleep.test.ts](../../../../packages/sdk/test/session-sleep.test.ts)"
  - "[code://packages/sdk/test/agents-channel.test.ts](../../../../packages/sdk/test/agents-channel.test.ts)"
---

Turning an agent off now stops every session on it. Under `finish`, a person's message during the last turn keeps nothing awake. The session sleeps when the turn ends. A queued message stays pending, and runs when the agent is turned on again. A sleeping session is woken for it. A chat that cannot be resumed now sleeps for its agent turned off. A chat of a session inside a machine is one. Such a chat also sleeps for an archive when it has no turns.

## What was built

- [`code://packages/sdk/src/host/sleep.ts`](../../../../packages/sdk/src/host/sleep.ts) - `stirred` and `wake` no longer drop a sleep deferred for an agent turned off, so `cancelSleepAfterTurn` from `agentTurnedOn` is the only cancel. `stirred` lost its unused `origin` parameter. `awake` skips the `resumable` refusal for `agentOff`, and for `archive` where the chat has no turns. `runQueues(provider)` starts the head of each chat that holds a pending message on a session on `provider`. It wakes a sleeping session first, and leaves asleep a session with nothing pending.
- [`code://packages/sdk/src/host/queuedrain.ts`](../../../../packages/sdk/src/host/queuedrain.ts) - `tryConsume` starts nothing on a chat whose provider `agentRefusal` refuses, turned off or paused. `drainQueue(chat)` is the entry point `runQueues` uses.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - the call to `stirred` without `origin`. `agentTurnedOn` calls `runQueues`.
- [`code://packages/sdk/src/agents/channel.ts`](../../../../packages/sdk/src/agents/channel.ts) - `turnedOn` is told after the fold, in `take`, as its doc says. Before, it was told in `sync`, before the fold. It is also told for a record that was paused and is not now.
- [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts) - the docs of `agentOffSessions`, `agentTurnedOff` and `agentTurnedOn`.
- [`code://packages/server/src/config.ts`](../../../../packages/server/src/config.ts) and [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - the `agentOffSessions` comment and schema description.
- [`code://docs/sdk/HOST.md`](../../../../docs/sdk/HOST.md), [`code://docs/server/CONFIGURE.md`](../../../../docs/server/CONFIGURE.md), [`code://docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) and [`code://docs/updates/v0_16.md`](../../../../docs/updates/v0_16.md) - a queued message runs when the agent is on again.
- [`code://packages/sdk/test/session-sleep.test.ts`](../../../../packages/sdk/test/session-sleep.test.ts) and [`code://packages/sdk/test/agents-channel.test.ts`](../../../../packages/sdk/test/agents-channel.test.ts) - the cases below. The agents channel harness takes `modes`, which tells the host the off and paused records as the daemon does.

## Verified

- `packages/sdk/test/session-sleep.test.ts`: 40 tests pass. The new cases are below.
  - Under `finish`, a person's message during the last turn keeps nothing awake. This case replaces the case that said the opposite.
  - Under `finish`, a message queued during the last turn is pending after the sleep. After `agentTurnedOn` alone, the session wakes, the message runs and the queue is empty.
  - Under `finish`, the same message on a session still awake runs after `agentTurnedOn`, with no wake and no sleep.
  - A sleeping session with nothing queued stays asleep after `agentTurnedOn`.
  - A chat with `resumable: false` stays awake past its quiet, and sleeps for `agentOff`, under `sleep` and under `finish`.
  - An archived chat with no turns and `resumable: false` sleeps. One with turns stays awake.
  - The first two task 01 cases and three of the task 02 cases fail on the code before this plan.
- `packages/sdk/test/agents-channel.test.ts`: 64 tests pass. Three cases are new, through the disable, pause and enable calls a client makes.
  - Under `sleep`, a message queued behind a running turn stays queued when the turn is stopped. It runs in the woken session after the enable. This case fails while `turnedOn` is told before the fold, because the host no longer serves the agent then.
  - Under `finish`, a message queued during the last turn runs in the woken session after the enable.
  - A message queued while the agent is paused runs after the agent is resumed, with no other action. This case fails without the paused ids in the channel.
- The whole sdk suite through the queue (`packages/sdk`): 302 files, 5521 passed, 6 skipped.
- `packages/server/test/server-root-config.test.ts` and `packages/server/test/config-check.test.ts`: 133 passed, after the schema description changed again.
- `pnpm typecheck` passed. The repo has no `lint` script.

## Departures from the plan

- Task 01 - `wake` also dropped a deferred sleep. It no longer does, so that `agentTurnedOn` is the only cancel, as step 1 says.
- Task 01 - the queue runs when the agent is turned on, through `runQueues` from `agentTurnedOn`, and not at every wake. A drain at every wake would start a turn under the turn a waker is about to apply. A queue whose session is woken for another reason runs at the next action that drains it.
- Task 01 - `turnedOn` in the agents channel was told before the fold that serves the agent again, against its own doc. A sleeping session could not be woken then. It is now told after the fold.
- Task 01 - the drain skip uses `agentRefusal`, as step 2 says, so a paused agent's queue waits too. Before, the drain started the head and the turn ended at once with `<id> is paused.`. A record that goes from paused back to enabled now runs its queues, as a record turned on does. The agents channel tells `turnedOn` for it after the fold. The cancel of deferred sleeps in `agentTurnedOn` finds none for a paused agent. A record moved from off to paused is told `turnedOn` too, and the drain still refuses it until it is resumed.
- Task 01 - the schema description in `options.ts` and the docs in `PLUGINS.md` and `v0_16.md` also described `finish`, and were corrected with the other two.

## Left for later

- None.
