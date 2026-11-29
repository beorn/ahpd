---
title: A finished turn sleeps its session
status: done
depends: [task-02-turning-an-agent-off-sleeps-its-sessions.md]
layer: "sdk"
refs:
  - git://39f5cc389 - beorn's fork: `stopWhenQuiet`, which sleeps a quiet session at once and keeps a busy one for the sweep
  - "[code://packages/sdk/src/host/sleep.ts](../../../../packages/sdk/src/host/sleep.ts) - `awake`, `sleep` and the sweep"
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts) - `agentTurnedOff`, which does nothing under `finish` today"
---

## Objective

Under `agentOffSessions: finish`, turning an agent off lets a running turn finish, and then puts the session to sleep.
A session with no running turn sleeps at once, as under `sleep`.

## Files

- `UPDATE: packages/sdk/src/host.ts` - `agentTurnedOff` under `finish` sleeps the quiet sessions and keeps the busy ones for later.
- `UPDATE: packages/sdk/src/host/sleep.ts` - a set of sessions to sleep once their turns end, which the sweep drains, as beorn's `stopWhenQuiet`.
- `UPDATE: packages/sdk/test/session-sleep.test.ts` - the `finish` cases.
- `UPDATE: packages/sdk/test/agents-channel.test.ts` - the `finish` case sleeps the session after its turn.
- `UPDATE: docs/sdk/HOST.md` - the `agentOffSessions` row says that `finish` sleeps after the turn.
- `UPDATE: docs/server/CONFIGURE.md` - the same row.
- `UPDATE: packages/sdk/src/agents/channel.ts`, `packages/server/src/commands/run.ts` and `packages/sdk/src/host.ts` - the optional `turnedOn` hook and `Host.agentTurnedOn`, which drop the sessions of an agent turned on again from the set.
- `UPDATE: docs/sdk/HOST.md` and `docs/plugins/PLUGINS.md` - the disable text says that `finish` sleeps the session after its turn.

## Steps

1. Read `git show 39f5cc389 -- packages/sdk/src/host/sleep.ts` in `/github/ahpd`.
2. Under `finish`, sleep each session of the agent that runs no turn, with reason `agentOff`.
3. Keep each session that runs a turn in a set, and sleep it when its last turn ends.
4. Drop a session from the set when a person wakes it or sends it a message.
5. Log a session in the set that its sleep refused, with the reason.
6. When a person turns the agent on again, drop its sessions from the set.
7. Change the `finish` case in `agents-channel.test.ts` so the session sleeps after its turn.
8. Add the quiet and the busy cases to `session-sleep.test.ts`.
9. Change the two docs rows.

## Validation

- `session-sleep.test.ts`: under `finish`, a quiet session sleeps at once.
- `session-sleep.test.ts`: under `finish`, a session with a running turn sleeps after the turn completes.
- `session-sleep.test.ts`: a session of another agent stays awake.
- `agents-channel.test.ts`: the `finish` case completes the turn, then the session sleeps.
- The sdk and server suites pass through the test queue.

## Resume

Built and validated.
`Sleep.sleepAfterTurn` puts a session to sleep for `agentOff` at once where no chat of it runs a turn, and else keeps it in a set.
Each turn end and each sweep drain the set. A session sleeps once none of its chats runs a turn.
A wake, and a client's `chat/turnStarted` or `chat/pendingMessageSet` on the session, drop it from the set.
A refusal is logged by the sleep, and the session is then dropped from the set.
`agentTurnedOff` calls `sleepAfterTurn` under `finish` and `sleep(uri, 'agentOff')` under `sleep`.
The channel's `turnedOn` hook calls `Host.agentTurnedOn` for a record that was off and is open again, and that drops the agent's sessions from the set.
