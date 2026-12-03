---
title: A pi server asks for a sign-in
status: done
depends: [task-01-pi-offers-each-servers-tools.md]
layer: "agent-pi"
refs:
  - "[code://packages/agent-acp/src/session.ts#L409-L434](../../../../packages/agent-acp/src/session.ts#L409-L434) - agent-acp's `authenticated` and `expired`"
  - "[code://packages/sdk/src/types/session.ts#L956-L968](../../../../packages/sdk/src/types/session.ts#L956-L968) - `Session.expired`"
---

## Objective

A server that refuses with 401 or 403 reads `authRequired` with the challenge's resource.
A targeted token reaches it through `authenticated` on the next request, and `expired` takes it away and draws reason `expired`.

## Files

- `UPDATE: packages/agent-pi/src/mcp.ts` - the refusal callback, the tokens by server and the header function.
- `UPDATE: packages/agent-pi/src/session.ts` - `authenticated` and `expired` on the session.
- `UPDATE: packages/agent-pi/test/agent-pi-mcp.test.ts` - the cases in *Validation*.

## Steps

1. On the client's refusal, draw the server `authRequired`, or `insufficientScope` for a 403 with a scope, with the challenge's resource.
2. Keep a targeted token by server in `authenticated`, and answer true for a server of this session.
3. Send the kept token from the header function on each request.
4. In `expired`, drop the server's token and draw `authRequired` with reason `expired`.

## Validation

- `packages/agent-pi/test/agent-pi-mcp.test.ts`: a 401 reads `authRequired`.
- The same file: a targeted token makes the next call carry `Bearer <token>`, and a renewal applies with no reconnect.
- The same file: `expired` removes the token, and the row reads reason `expired`.
- The agent-pi suite passes.

## Resume

`mcp.ts` sends the kept token from the client's `headersFor` on each request, and the client's `onRefusal` draws the row. `authenticated` and `expired` on the session call `mcp.authenticated` and `mcp.expired`, by the row's id.
