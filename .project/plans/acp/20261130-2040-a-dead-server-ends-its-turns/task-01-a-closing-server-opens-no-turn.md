---
title: A closing server opens no turn
status: implemented
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/opening.ts#L672-L717](../../../../packages/agent-acp/src/session/opening.ts#L672-L717) - the handlers and `connection.ended`"
---

## Objective

An update from a connection that is not `ctx.live` is dropped, and a server that dies ends an open agent's own turn.

## Files

- `UPDATE: packages/agent-acp/src/session/opening.ts:673-675` - wrap `update` so it drops a call while `ctx.live !== connection` after the opening.
- `UPDATE: packages/agent-acp/src/session/opening.ts:713-717` - end the agent's own turn when the live connection ends.
- `UPDATE: packages/agent-acp/src/session/turn.ts` - expose a way to end the agent's own turn as `complete`.
- `UPDATE: packages/agent-acp/test/` - the stop and own-turn suites; find them with `rg -ln "StopGraceEnded\|openOwnTurn" packages/agent-acp/test`.

## Steps

1. Wrap `ctx.sessionUpdate` for each connection with a check that the connection is still `ctx.live`, once the opening set it.
2. In `connection.ended`, end an open agent's own turn first, then clear `ctx.live`.
3. Add a case: a stop whose grace ends, then an update from the old server.
4. Add a case: a server that exits during an agent's own turn, with `ownTurnQuietMs` 0.

## Validation

- The first case opens no turn.
- The second case ends the agent's own turn.
- `node tools/test-run.mjs <the suites>` passes.

## Resume

- Built. `opening.ts` drops an update from a connection that is not `ctx.live`, and `connection.ended` ends an open agent's own turn as `complete` before it clears `ctx.live`. `turn.ts` already had `endOwnTurn`, which is the way used.
- The fixture has `--says-on-close` and `--own-exits`. The quiet suite has the late-update case and the own-turn suite has the server-exit case. Both cases failed before the change and pass after it.
