---
title: An agent turned off stays off
domain: host
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - https://github.com/ahpio/ahpd/issues/287#issuecomment-7283921627 - beorn's review of 2026-11-30, the two #519 findings
  - "[code://packages/sdk/src/host/sleep.ts#L219-L240](../../../../packages/sdk/src/host/sleep.ts#L219-L240) - `awake`: a chat that cannot be resumed refuses every sleep, `agentOff` too"
  - "[code://packages/sdk/src/host/sleep.ts#L430-L438](../../../../packages/sdk/src/host/sleep.ts#L430-L438) - a person's turn or pending message cancels the sleep after the turn"
  - "[code://packages/sdk/src/host/sleep.ts#L265-L299](../../../../packages/sdk/src/host/sleep.ts#L265-L299) - `afterTurn`, `sleepAfterTurn` and `turnsEnded`"
  - "[code://packages/sdk/src/host/sleep.ts#L470-L482](../../../../packages/sdk/src/host/sleep.ts#L470-L482) - a session whose agent is off is not woken"
  - "[code://packages/server/src/config.ts#L386-L392](../../../../packages/server/src/config.ts#L386-L392) - `agentOffSessions`: `finish` takes no new message"
  - "[code://packages/sdk/src/sessions/nested.ts#L1506-L1513](../../../../packages/sdk/src/sessions/nested.ts#L1506-L1513) - a nested chat is never resumable"
  - "[code://packages/sdk/src/host.ts#L2285-L2303](../../../../packages/sdk/src/host.ts#L2285-L2303) - `agentTurnedOff` picks only the sessions on that agent"
  - plans/host/20261128-2009-archive-and-agent-off-sleep/plan.md - the plan that built agent-off sleep
---

## Goal

Turning an agent off stops every session on it. Under `finish`, a message sent during the last turn waits until the agent is on again, and a nested chat of that agent stops too.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `1eb903fb9`.

### Gaps

- Under `finish`, a person's `chat/pendingMessageSet` removes the session from `afterTurn`, so the session never sleeps and runs the message on an agent that is off.
- A nested chat answers `resumable() === false`, and `awake` refuses every sleep for it, `agentOff` too. The session keeps running on an agent that is off.
- An archived nested chat that never had a turn refuses its archive sleep, with nothing to resume.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix every real finding of beorn's review before 0.16.0 | Softov, 2026-11-30: "All real ones before 0.16.0" | 01, 02 |
| Off means off: the session sleeps after its turn, and a queued message stays pending until the agent is on | Softov, 2026-11-30: "Off means off" | 01 |
| An `agentOff` sleep stops a nested chat of that agent; its history stays, and the next message starts a new backend conversation | Softov, 2026-11-30: "Stop it" | 02 |
| A chat with no turns may sleep for an archive whatever `resumable` says | (defaulted: it has nothing to resume) | 02 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-queued-message-waits-for-the-agent](task-01-a-queued-message-waits-for-the-agent.md) | implemented | - |
| [02 - agent-off-stops-a-nested-chat](task-02-agent-off-stops-a-nested-chat.md) | implemented | - |

## Risks and tradeoffs

- A person who queued a message during the last turn sees it wait. The pending message carries it, so nothing is lost.
- A stopped nested chat loses its backend context. Its turns stay readable.

## Resume state

- **Done so far:** tasks 01 and 02 are implemented; see [implemented.md](implemented.md).
- **Next action:** review.
- **Open questions:** none.
- **Watch out for:** a queued message runs when the agent is turned on again, from off or from paused. The agents channel tells `turnedOn` for both, after the fold.

## Final verification checklist

- [ ] Under `finish`, a message queued during the last turn is pending after the session sleeps.
- [ ] That message runs after the agent is on and the session wakes.
- [ ] Under `sleep` and `finish`, a nested chat of the turned-off agent stops.
