---
title: A dead server ends its turns - implemented
date: 2026-11-30
refs:
  - "[code://packages/agent-acp/src/session/opening.ts](../../../../packages/agent-acp/src/session/opening.ts)"
  - "[code://packages/agent-acp/src/session/turn.ts](../../../../packages/agent-acp/src/session/turn.ts)"
  - "[code://packages/agent-acp/test/agent-acp-quiet.test.ts](../../../../packages/agent-acp/test/agent-acp-quiet.test.ts)"
  - "[code://packages/agent-acp/test/agent-acp-own-turn.test.ts](../../../../packages/agent-acp/test/agent-acp-own-turn.test.ts)"
---

A turn of an ACP agent now always ends. A server that the session let go of opens no new turn. A server that dies ends the agent's own turn that it ran. A stop during the opening or the model change ends the turn after `stopGraceMs`. A long tool call stays in one turn of the agent's own. That turn has a unique id. It keeps the content that the host was still keeping when a prompt arrived.

## What was built

- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts) - the `update` handler drops an update when its connection is not `ctx.live`. On `connection.ended`, an open agent's own turn ends as `complete`, then `ctx.live` and `ctx.opening` are cleared.
- [`code://packages/agent-acp/src/session/turn.ts`](../../../../packages/agent-acp/src/session/turn.ts) - `toolBound` is the open-call rule of `promptLook` and of the own turn's look. `beforePrompt` is the stop-only look on `ctx.open()` and `ctx.changeModel()`. The grace logs one line when it ends a turn. The own turn's id is `turn-<uuid>`. While content is kept, `sendMessage` holds the prompt until `ctx.keeping` settles.
- [`code://packages/agent-acp/test/fixtures/acp-server.mjs`](../../../../packages/agent-acp/test/fixtures/acp-server.mjs) - the flags `--own-image`, `--own-held`, `--own-exits` and `--says-on-close`.
- [`code://packages/agent-acp/test/agent-acp-quiet.test.ts`](../../../../packages/agent-acp/test/agent-acp-quiet.test.ts) - the late-update case and the stop during the opening.
- [`code://packages/agent-acp/test/agent-acp-own-turn.test.ts`](../../../../packages/agent-acp/test/agent-acp-own-turn.test.ts) - the server-exit case, the long tool call and the kept attachment.

## Verified

- `agent-acp-quiet.test.ts` passes on Linux through the test queue, 8 cases. `agent-acp-own-turn.test.ts` passes, 6 cases.
- Each of the 5 new cases failed with the source change taken out, and passes with it.
- The other 29 suites of `packages/agent-acp/test` pass one at a time, 421 cases.
- `pnpm typecheck` passes. The repo has no `lint` script.

## Departures from the plan

- Task 02 - the model change is watched for a stop only, with no silence bound. The `set*` calls of `config.ts` get the opening's bound in [every-acp-call-has-a-bound](../20261130-2040-every-acp-call-has-a-bound/plan.md), task 02.
- Task 02 - after a stop during an open that never answered, the turn's catch closes the server on `ctx.live`, because `connection` is not set yet. Without that, the opening's server ran until the session closed.
- Task 03 - the own turn's check now runs at least every second. With the tool's bound of 900 s, its timer slept past the end of the call.
- Task 03 - `sendMessage` ends the own turn at once when nothing is kept. When content is kept, the prompt waits in `pendingTurns` and the own turn's end sends it. The prompt is in `pendingTurns` from the start, so a stop in that time drops it.
- Task 01 - `turn.ts` already had `endOwnTurn`, so no new export was added.

## Left for later

- A server can die while a prompt waits for kept content. The own turn ends first, as task 01 says. Its end sends the prompt before `ctx.opening` is cleared, so the prompt goes to the dead server. That turn fails with the server's exit, and the next turn spawns a new server.
