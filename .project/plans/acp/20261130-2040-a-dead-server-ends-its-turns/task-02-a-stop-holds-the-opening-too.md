---
title: A stop holds the opening too
status: implemented
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/turn.ts#L75-L89](../../../../packages/agent-acp/src/session/turn.ts#L75-L89) - `stoppable`"
  - "[code://packages/agent-acp/src/session/turn.ts#L600-L618](../../../../packages/agent-acp/src/session/turn.ts#L600-L618) - the prompt's watch and the end on `StopGraceEnded`"
---

## Objective

A stop during a turn's opening or model change ends the turn after `stopGraceMs`, and every turn the grace ends is logged.

## Files

- `UPDATE: packages/agent-acp/src/session/turn.ts` - watch the turn's `ctx.open()` and `changeModel()` with `stoppable` as the prompt is.
- `UPDATE: packages/agent-acp/src/session/turn.ts:615-618` - log the turn id and the provider when the grace ends a turn.
- `UPDATE: packages/agent-acp/test/` - the stop suite.

## Steps

1. Wrap the opening and the model change of a turn in `watched(..., stoppable(<the opening's look>))`.
2. Log one line before `endTurn(turnId, 'cancelled')` on `StopGraceEnded`.
3. Add a case: a server that never answers `initialize`, then a stop.

## Validation

- The case ends the turn as cancelled after `stopGraceMs`, not `openingQuietMs`.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

- Built. `send` watches `ctx.open()` and `ctx.changeModel()` with `stoppable`, with a look that has no bound of its own. A `StopGraceEnded` from the model change goes to the outer catch. When the open never answered, the catch closes the opening's server from `ctx.live`. The catch logs the turn id and the provider.
- The quiet suite has the case of a server that never answers `initialize`. It failed before the change and passes after it.
