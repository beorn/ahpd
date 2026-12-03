---
title: A running run reads interrupted
status: implemented
depends: []
layer: "agent-cofold"
refs:
  - "[code://packages/agent-cofold/src/transcript.ts#L50-L55](../../../../packages/agent-cofold/src/transcript.ts#L50-L55) - `INTERRUPTED`"
  - "[code://packages/agent-cofold/src/transcript.ts#L289-L299](../../../../packages/agent-cofold/src/transcript.ts#L289-L299) - the turn's state by run status"
  - "[code://packages/agent-cofold/src/agent.ts#L1120-L1135](../../../../packages/agent-cofold/src/agent.ts#L1120-L1135) - `transcript`"
---

## Objective

`turnsOf` reads a run whose status is `running` as a turn in the `error` state. Its last part is VS Code's error for a turn cut off, without `resumable`.

## Files

- `UPDATE: packages/agent-cofold/src/transcript.ts:50-55` - an error part for a run cut off with no question, beside `INTERRUPTED`.
- `UPDATE: packages/agent-cofold/src/transcript.ts:289-299` - `running` reads `error`, and its turn ends with the new part.
- `UPDATE: packages/agent-cofold/test/agent-cofold-store.test.ts` - a case for a run left `running`.

## Steps

1. Find each place where the host calls a backend's `transcript`.
2. Check that no call reads a session with a live run in this host. If one does, stop and say where.
3. Add an error part with the same `errorType` and message as `INTERRUPTED`, and no `resumable`.
4. In `turnsOf`, read a run with status `running` as `error`, and end its turn with that part.
5. Keep `stopped` and `completed` as `complete`.
6. Add a case that writes a session with one run left `running`, then reads it with `turnsOf`.
7. Assert the turn's state is `error`, its last part is `executionInterrupted`, and the part has no `resumable`.

## Validation

- Run `packages/agent-cofold/test/agent-cofold-store.test.ts` through the queue. It passes with the new case.
- Run `packages/agent-cofold/test/agent-cofold-plugin.test.ts` and `packages/agent-cofold/test/import-conversation.test.ts` through the queue. Both pass.
- Run `pnpm typecheck` under the lock. It passes.

## Resume

