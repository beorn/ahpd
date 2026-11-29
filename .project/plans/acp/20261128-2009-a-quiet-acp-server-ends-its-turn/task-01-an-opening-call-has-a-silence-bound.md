---
title: An opening call has a silence bound
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/opening.ts#L495-L640](../../../../packages/agent-acp/src/session/opening.ts#L495-L640) - the opening path"
---

## Objective

`initialize`, `session/new`, `session/load` and `session/resume` each fail by name when the server is silent past `openingQuietMs`.

## Files

- `UPDATE: packages/agent-acp/src/session/opening.ts:495-640` - each opening call races a silence clock that every server message restarts.
- `UPDATE: packages/agent-acp/src/plugin.ts` - the `openingQuietMs` option, its schema and its description.
- `CREATE: packages/agent-acp/test/agent-acp-quiet.test.ts` - a server that answers no `initialize`, and one that answers no `session/new`.
- `UPDATE: packages/agent-acp/test/fixtures/acp-server.mjs` - a mode that never answers a named method.

## Steps

1. Add a silence clock that each server message restarts, and that rejects with a reason.
2. Race `initialize` and each of the three opening calls against the clock.
3. Fail the turn that waited on the opening with the reason, and let the chat take the next message.
4. Add `openingQuietMs` to the plugin options, 60000 by default, where zero is no limit.
5. Teach `acp-server.mjs` a mode that never answers a named method.
6. Write the tests with a short bound.

## Validation

- `agent-acp-quiet.test.ts`: a silent `initialize` and a silent `session/new` each fail the turn by name.
- A replay that streams updates for longer than the bound is not cut.
- The agent-acp suite passes.

## Resume

Built on 2026-11-28. `quiet.ts` holds the clock, and `connection.ts` says when the server last wrote on stdout.

