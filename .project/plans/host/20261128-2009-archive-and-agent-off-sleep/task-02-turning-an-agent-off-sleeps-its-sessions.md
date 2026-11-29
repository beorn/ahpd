---
title: Turning an agent off sleeps its sessions
status: done
depends: [task-01-an-archive-stops-a-chat-that-never-spoke.md]
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L45-L47](../../../../packages/sdk/src/agents/channel.ts#L45-L47) - the disable"
---

## Objective

A disable sleeps every session of the agent by default, or lets them finish with `agentOffSessions: "finish"`.

## Files

- `UPDATE: packages/sdk/src/agents/channel.ts` - a disable sleeps the agent's sessions when the key is `sleep`.
- `UPDATE: packages/server/src/commands/options.ts` - the `agentOffSessions` key.
- `UPDATE: packages/sdk/test/agents-channel.test.ts` - a disable with each value.
- `UPDATE: docs/sdk/HOST.md` - the key.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Add `agentOffSessions` with `sleep` and `finish`, `sleep` by default.
2. Sleep each session of the agent on a disable when the key is `sleep`.
3. Keep today's behaviour when the key is `finish`.
4. Check that an enable and a message wake the session into its conversation.
5. Document the key, and say the changed default in the release note.

## Validation

- `agents-channel.test.ts`: `sleep` stops a running session; `finish` lets its turn end.
- A session resumes after the agent is on again.
- The sdk and server suites pass.

## Resume

Built and validated.
The root config key `agentOffSessions` takes `sleep`, the default, or `finish`, and a push applies at the next disable.
The agents channel tells the host of an agent turned off before the fold.
The host's `agentTurnedOff` sleeps each session on it with the `agentOff` reason.
That sleep stops a running turn and ignores a watching client.
The release note was not written, by the coordinator's instruction.
