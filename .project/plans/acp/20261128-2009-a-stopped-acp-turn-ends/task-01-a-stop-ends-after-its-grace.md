---
title: A stop ends after its grace
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session.ts#L338-L350](../../../../packages/agent-acp/src/session.ts#L338-L350) - `abort`"
---

## Objective

A stopped turn ends as cancelled when the server answers, or when `stopGraceMs` runs out, and the record keeps its end.

## Files

- `UPDATE: packages/agent-acp/src/session.ts:338-350` - `abort` arms a grace timer after `session/cancel`.
- `UPDATE: packages/agent-acp/src/session/turn.ts` - the turn ends once, by the answer or by the timer, and a late answer is dropped.
- `UPDATE: packages/agent-acp/src/plugin.ts` - the `stopGraceMs` option.
- `UPDATE: packages/agent-acp/test/agent-acp-turn.test.ts` - a server that ignores `session/cancel`.
- `UPDATE: packages/agent-acp/README.md` - the option.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.
- `UPDATE: packages/agent-acp/test/fixtures/acp-server.mjs` - a mode that ignores `session/cancel`.

## Steps

1. Arm a timer of `stopGraceMs` in `abort` after it sends `session/cancel`.
2. End the turn as cancelled when the timer fires, and write the end to the record.
3. Clear the timer when the prompt answers first.
4. Drop a prompt answer that arrives after the timer ended the turn.
5. Teach `acp-server.mjs` a mode that ignores `session/cancel`.
6. Add the option, the README line and the release note.

## Validation

- `agent-acp-turn.test.ts`: a server that ignores the cancel has its turn ended after the grace.
- A server that answers the cancel ends the turn as today, with no wait.
- The agent-acp suite passes.

## Resume

Built on 2026-11-28. The grace runs inside the prompt's look in `quiet.ts`, so one timer watches both the silence and the stop.

