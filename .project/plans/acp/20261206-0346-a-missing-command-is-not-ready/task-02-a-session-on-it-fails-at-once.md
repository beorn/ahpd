---
title: A session on it fails at once
status: done
depends: [task-01-a-missing-program-is-unavailable.md]
layer: agent-acp
refs:
  - "[code://packages/agent-acp/src/agent.ts](../../../../packages/agent-acp/src/agent.ts) - `create`, where a session of the agent starts"
  - "[code://packages/agent-acp/src/connection.ts#L171-L178](../../../../packages/agent-acp/src/connection.ts#L171-L178) - the sentence a spawn that finds no program fails with today"
  - "[code://packages/sdk/src/machines/computers.ts#L30-L33](../../../../packages/sdk/src/machines/computers.ts#L30-L33) - `machineAsked`, whether a session is placed in a machine"
---

## Objective

A session on an ACP agent whose program is missing on the host fails at its start with the sentence of task 01.
A session placed in a machine by its own `computer` setting is not checked against the host's PATH.

## Files

- `UPDATE: packages/agent-acp/src/agent.ts` - reject `create` with the sentence when the program is missing and `machineAsked(start)` names no machine.
- `UPDATE: packages/agent-acp/src/connection.ts:171-178` - say a spawn's `ENOENT` with the same sentence and the hint the connection is given.
- `UPDATE: packages/agent-acp/src/types.ts` - add `installHint` to `AcpConnectionOptions`, given only to a spawn on this host.
- `UPDATE: packages/agent-acp/src/catalog.ts` - hand the hint to the listing's spawn.
- `UPDATE: packages/agent-acp/src/session/opening.ts` - hand the hint to the session's spawn.
- `UPDATE: packages/agent-acp/src/adapter.ts:82` - read the new sentence as a server that could not start.
- `UPDATE: packages/agent-acp/test/agent-acp-failure.test.ts` - the host fails a session's creation with the sentence, and a missing spawn says it too.
- `UPDATE: packages/agent-acp/test/agent-acp-catalog.test.ts` - the listing's missing command says the new sentence.

## Steps

1. In `acpAgent`'s `create`, ask `machineAsked(start)` first.
2. Reject with `notInstalled(program, hint)` when `machineAsked` names nothing and `missingProgram` names a program.
3. Add an `installHint` to the options `connectAcp` takes.
4. Say `ENOENT` with `notInstalled(command, installHint)` in `unstarted`.
5. Pass the hint from the session's spawn and from the listing's spawn.
6. Add `is not installed` to the pattern in `adapter.ts` that reads a server that could not start.

## Validation

- `packages/agent-acp/test/agent-acp-failure.test.ts` holds these cases:
  - A session through a host fails its creation with the sentence, and spawns nothing.
  - The host check does not refuse a session whose `computer` setting names a machine.
- `packages/agent-acp/test/agent-acp-catalog.test.ts`: the listing's failure says `is not installed`.
- `node tools/test-run.mjs <file>` for each file.

## Resume

Done 2026-12-06.
The host's `createSession` asks the backend for the session at once, so the create itself is refused with the sentence as `INVALID_PARAMS`.
The two cases that had a session start on a missing command now start it on a command that goes missing before the first turn.

