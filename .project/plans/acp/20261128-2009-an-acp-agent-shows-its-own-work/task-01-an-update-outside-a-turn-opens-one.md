---
title: An update outside a turn opens one
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/handlers.ts#L374](../../../../packages/agent-acp/src/session/handlers.ts#L374) - the drop"
---

## Objective

An update that arrives outside every turn opens a turn of the agent's own, which ends when the agent goes quiet.

## Files

- `UPDATE: packages/agent-acp/src/session/handlers.ts:353-374` - an update with no turn opens one with origin `agent`.
- `UPDATE: packages/agent-acp/src/session/turn.ts` - an own turn ends at the quiet time, at `idle`, or when a prompt starts.
- `UPDATE: packages/agent-acp/src/plugin.ts` - the `ownTurnQuietMs` option.
- `CREATE: packages/agent-acp/test/agent-acp-own-turn.test.ts` - a server that sends updates with no prompt.
- `UPDATE: packages/agent-acp/README.md` - the option.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.
- `UPDATE: packages/agent-acp/test/fixtures/acp-server.mjs` - a mode that sends updates with no prompt.

## Steps

1. Open a turn with origin `agent` in `heard` when no turn runs and no load replays.
2. Map the update into it the same way `heard` maps a prompt's update.
3. End the turn after `ownTurnQuietMs` with no update.
4. End it at once on a v2 `state_update` with `idle`.
5. End it before a new prompt starts its own turn.
6. Teach `acp-server.mjs` to send updates with no prompt.
7. Add the option, the README line and the release note.

## Validation

- `agent-acp-own-turn.test.ts`: the updates show in a turn with origin `agent`, which ends after the quiet time.
- A prompt sent during an own turn ends it first.
- The agent-acp suite passes.

## Resume

Built on 2026-11-28.
The own turn opens in `sessionUpdate`, and `openOwnTurn` in `turn.ts` builds it with the same `startTurn` and `mappingFor` a prompted turn uses.
The sdk host's `dispatch` ends a turn the backend started itself before a person's turn starts, so it stays in the history.
An ACP v2 `state_update` cannot reach `heard`: the SDK's v1 schema refuses it, so no code handles `idle`.
