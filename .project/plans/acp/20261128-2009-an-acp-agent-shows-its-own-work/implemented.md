---
title: An ACP agent shows its own work - implemented
date: 2026-11-28
refs:
  - "[code://packages/agent-acp/src/session/turn.ts](../../../../packages/agent-acp/src/session/turn.ts)"
  - "[code://packages/agent-acp/src/session/handlers.ts](../../../../packages/agent-acp/src/session/handlers.ts)"
---

Work an ACP agent starts on its own now shows as a turn with origin `agent`.
The turn ends when the server goes quiet, when a prompt starts, or when a person stops it.

## What was built

- [`code://packages/agent-acp/src/session/handlers.ts`](../../../../packages/agent-acp/src/session/handlers.ts) - `sessionUpdate` opens a turn of the agent's own for an update outside every turn and every load.
- [`code://packages/agent-acp/src/session/turn.ts`](../../../../packages/agent-acp/src/session/turn.ts) - `openOwnTurn` and `endOwnTurn`.
  - The own turn uses the same `startTurn` as a prompted turn, so it is on `ctx.watchedTurn` and the record.
  - `mappingFor` is the mapping builder that `send` built inline, and both now call it.
  - The turn says `chat/turnStarted` itself.
  - It ends as complete after `ownTurnQuietMs` with no word from the server.
  - A permission or a question that a person must answer holds the clock.
  - `sendMessage` ends it before the prompt starts, and it stays in the history.
- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - the backend's `emit` notes the id of a turn the backend started itself in `ctx.ownTurns`.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - `dispatch` ends that turn as complete before it applies a new `chat/turnStarted`.
  - The rule covers only a turn the backend started itself.
  - A turn that a client or the host started, also one with origin `agent`, is replaced as the protocol says.
  - The reducer then moves the own turn into the chat's history above the new turn.
  - The backend's late `chat/turnComplete` for that turn is stale, and the host drops it.
  - The rule is in the host, so it holds for every backend.
- [`code://packages/agent-acp/src/session.ts`](../../../../packages/agent-acp/src/session.ts) - `abort` ends an own turn as cancelled after it sends `session/cancel`.
- [`code://packages/agent-acp/src/session/quiet.ts`](../../../../packages/agent-acp/src/session/quiet.ts) - `OWN_TURN_QUIET_MS`, 30000.
- The `ownTurnQuietMs` option is in `AcpOptions`, the record schema, the bounds, the live keys and the README.
- [`code://packages/agent-acp/test/fixtures/acp-server.mjs`](../../../../packages/agent-acp/test/fixtures/acp-server.mjs) - `--own-after=<ms>` sends a message and a tool call with no prompt.

## Verified

- `agent-acp-own-turn.test.ts` passes 3 cases.
  - The updates show in a turn with origin `agent`, which ends after the quiet time.
  - That turn is in the chat's turns and in the record.
  - A prompt sent during an own turn ends it first, and both turns are in the history.
  - A stop ends it as cancelled.
- `echo-origin.test.ts` in the sdk has a new case.
  - A person's start ends the agent's own turn first, and the own turn is in the chat's history.
- The sdk suite passes 5437 cases in 296 files, with the protocol cases unchanged.
- The agent-acp suite passes 403 cases in 26 files.
- `pnpm typecheck` passes.

## Departures from the plan

- The ACP v2 `state_update` with `idle` is not handled.
  - agent-acp reads `session/update` with the SDK's v1 schema.
  - That schema refuses a `state_update`, so the update never reaches `heard`.
- A prompt during an own turn needed a change in the sdk host, which the plan did not name.
  - The host says the client's `chat/turnStarted` before it calls `sendMessage`, so the reducer replaced the own turn before the backend could end it.
  - Softov chose "End it, keep it in the chat" on 2026-11-28, so the host now ends the own turn first.
  - The rule covers only a turn the backend started itself, so the protocol cases 324 and 325 pass unchanged.
- A stop ends an own turn as cancelled at once.
  - The plan did not say what a stop does, and an own turn has no prompt answer to wait for.
- The fixture mode waits on a timer, because no client request starts the agent's own work.
- No line in `docs/updates/v0_16.md`, by instruction.

## Left for later

- A `state_update` with `idle`, once agent-acp speaks ACP v2.
