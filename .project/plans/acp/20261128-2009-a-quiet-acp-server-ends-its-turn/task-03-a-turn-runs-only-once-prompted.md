---
title: A turn runs only once it is prompted
status: dropped
depends: [task-02-a-prompt-has-a-silence-bound.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/turn.ts](../../../../packages/agent-acp/src/session/turn.ts) - where `ctx.active` is set"
---

## Objective

A turn is the chat's running turn only once its prompt is sent, so a server that never comes up leaves no running turn behind.

## Files

- `UPDATE: packages/agent-acp/src/session/turn.ts` - `ctx.active` is set when the prompt is sent, not when the turn is taken.
- `UPDATE: packages/agent-acp/test/agent-acp-quiet.test.ts` - a server that never starts leaves no `activeTurn`.

## Steps

1. Find the line that sets `ctx.active` for a new turn, and move it to the prompt's send.
2. Keep a turn that waits on the opening in the pending list, so a stop still reaches it.
3. Write the test with a server that never answers `initialize`.

## Validation

- The chat state has no `activeTurn` after the opening fails.
- A stop during the opening still ends the turn.
- The agent-acp suite passes.

## Resume

Dropped on 2026-11-28. Task 01 bounds the opening, so a server that never comes up fails the turn, and `endTurn` clears `ctx.active`. Moving `ctx.active` would change every reader of it.

