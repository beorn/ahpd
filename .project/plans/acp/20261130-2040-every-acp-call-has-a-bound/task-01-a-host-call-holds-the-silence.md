---
title: A host call holds the silence
status: implemented
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/turn.ts#L62-L69](../../../../packages/agent-acp/src/session/turn.ts#L62-L69) - the hold of `promptLook`"
  - "[code://packages/agent-acp/src/session/handlers.ts#L420-L600](../../../../packages/agent-acp/src/session/handlers.ts#L420-L600) - the file and terminal handlers"
---

## Objective

The turn's silence does not count while the host answers a request of the server.
Such a request is a file call, a terminal call or a client tool call.

## Files

- `UPDATE: packages/agent-acp/src/session/context.ts` - a count of requests the host is answering.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - each file, terminal and client tool handler raises the count and lowers it in `finally`.
- `UPDATE: packages/agent-acp/src/session/turn.ts:69` - the hold also reads the count; so does the own turn's look.
- `UPDATE: packages/agent-acp/test/` - the silence suite; find it with `rg -ln "toolQuietMs" packages/agent-acp/test`.

## Steps

1. Add `ctx.answering`, a number, to the session context.
2. Raise and lower it around each handler the host serves for the server.
3. Add `ctx.answering > 0` to the hold of `promptLook` and of the own turn.
4. Add a case: a `terminal/wait_for_exit` longer than `toolQuietMs`.

## Validation

- The case's turn ends as the server says, not on silence.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

Built on 2026-11-30. `ctx.answering` is raised around the file and terminal handlers in `handlers.ts` and around `ranByClient` in `clientcalls.ts`, and both looks read it. The case runs a command longer than `toolQuietMs` through a shell seam in `agent-acp-quiet.test.ts`.
