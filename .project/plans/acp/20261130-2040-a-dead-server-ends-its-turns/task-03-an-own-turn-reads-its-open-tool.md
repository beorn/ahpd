---
title: An own turn reads its open tool
status: implemented
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/turn.ts#L62-L69](../../../../packages/agent-acp/src/session/turn.ts#L62-L69) - `promptLook` raises the bound for an open tool call"
  - "[code://packages/agent-acp/src/session/turn.ts#L198-L215](../../../../packages/agent-acp/src/session/turn.ts#L198-L215) - `openOwnTurn`"
---

## Objective

An agent's own turn uses `toolQuietMs` while one of its tool calls is open.
Its id is unique, and it keeps its attachments when a prompt ends it.

## Files

- `UPDATE: packages/agent-acp/src/session/turn.ts:198-215` - the own turn's look takes `toolQuietMs` for an open call, as `promptLook` does; the id is `turn-` and `randomUUID()`.
- `UPDATE: packages/agent-acp/src/session/turn.ts:267` - await `ctx.keeping` before the agent's own turn ends.
- `UPDATE: packages/agent-acp/test/` - the own-turn suite.

## Steps

1. Share the open-call rule of `promptLook` with the own turn's look.
2. Use `randomUUID()` from `node:crypto` in the own turn's id.
3. In `sendMessage`, await `ctx.keeping`, then end the own turn, then send the prompt.
4. Add a case for a 40 s tool call in an own turn.
5. Add a case for an attachment that a prompt arrives during.

## Validation

- The tool call stays in one turn.
- The attachment is in the own turn's parts.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

- Built. `promptLook` and the own turn's look share `toolBound`. The own turn's check runs at least every second. The own turn's id is `turn-` and `randomUUID()`. `sendMessage` ends the own turn at once when nothing is kept, and otherwise holds the prompt in `pendingTurns` until `ctx.keeping` settles.
- The own-turn suite has the long tool call case and the kept attachment case. Both failed before the change and pass after it.
