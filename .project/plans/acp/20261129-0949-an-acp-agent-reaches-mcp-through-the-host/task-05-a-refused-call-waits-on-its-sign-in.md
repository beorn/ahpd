---
title: A refused call waits on its sign-in
status: implemented
depends: [task-01-a-held-request-is-matched-to-its-call.md, task-04-an-acp-agent-uses-the-pass-through.md]
layer: "sdk, agent-acp"
refs:
  - https://github.com/microsoft/vscode/blob/6d819674258f/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L7008-L7060 - VS Code holds an MCP call on a sign-in and dispatches `chat/toolCallAuthRequired`
  - "[code://packages/sdk/src/tools/server.ts](../../../../packages/sdk/src/tools/server.ts) - the pass-through of task 03"
  - "[code://packages/agent-acp/src/session/opening.ts](../../../../packages/agent-acp/src/session/opening.ts) - where a configured server's pass-through is opened"
---

## Objective

Hold a `tools/call` that upstream answered 401 only when its request carries `params._meta.callId`.
That id must name an open tool call of the running turn.
The call moves to `auth-required` with the server's own `auth`, so the session needs input.
A token for that server sends the same request again, and its answer is passed on.
The hold ends at the call's own bound, and the 401 is answered then.
A stopped turn or a closed session ends the hold at once, as it settles its permissions and questions.
The request is answered its 401 then too.
Any other request gets the 401 as it came, and no request is matched by order or by arguments.

## Files

- `UPDATE: packages/sdk/src/tools/server.ts` - `ProxyUpstream.hold`, the call id read off a `tools/call` body, and one retry in `forward`.
- `UPDATE: packages/agent-acp/src/session/opening.ts` - `holdCall` and `waitForToken`, hung on each server's pass-through.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - `settleHolds`, beside the settles of the permissions and questions.
- `UPDATE: packages/agent-acp/src/session.ts` - a token wakes the holds on its server, a hold is a session waiting, and a stopped turn or a closed session ends its holds.
- `UPDATE: packages/agent-acp/src/session/context.ts` - `holdWaiters`, the holds waiting on each server.
- `UPDATE: packages/agent-acp/src/mapping.ts` - an MCP contributor, which a ready may add after the call started.
- `UPDATE: packages/agent-acp/src/types.ts` - `AcpCall.mcp`, the customization id of the server whose request is held.
- `UPDATE: packages/agent-acp/test/fixtures/acp-server.mjs` - a prompt that calls the configured server with and without `_meta.callId`.
- `CREATE: packages/agent-acp/test/agent-acp-held-call.test.ts` - the three cases.

## Steps

1. Read `params._meta.callId` from a `tools/call` body in the pass-through, and nothing else.
2. On a 401 only, ask the backend to hold that id; hold nothing without one.
3. Match the id against the running turn's open calls, never by order or arguments.
4. Say the server's MCP contributor, then `chat/toolCallAuthRequired` with its `auth`.
5. Wait for a token for that server up to `clientToolTimeoutMs`, which is the call's own bound.
6. Send the held request once more with the token, and pass its answer on.
7. Say `chat/toolCallAuthResolved` when the token arrives, and answer the 401 at the bound.
8. End every hold with no token when the turn stops or the session closes, and answer the 401 then.

## Validation

- `agent-acp-held-call.test.ts`: a matching request shows `auth-required`, and completes after a token.
- `agent-acp-held-call.test.ts`: a request with no call id gets the 401 at once, while the named one waits.
- `agent-acp-held-call.test.ts`: no token comes, and the agent gets the 401 at the bound.
- `agent-acp-held-call.test.ts`: a held call, and the turn stops. The session stops waiting and the agent gets the 401.
- Every case fails on the code before this task, and the stopped-turn case on this task's first commit.
- The sdk and agent-acp suites pass through the test queue.

## Resume

Implemented. `ProxyUpstream.hold` is called only for a 401 whose `tools/call` body carries `params._meta.callId`, and only once. `forward` sends the same body again with the token the hold answers, or passes the original 401 on. An id no open call carries is not held, and a request without one is never read for any other field.

On the agent-acp side, `holdCall` matches the id in `ctx.mapping.calls` and uses nothing else. It marks the call with the server's customization id, says the MCP contributor on a `chat/toolCallReady`, then `chat/toolCallAuthRequired` with the customization's state less its `kind`. The wait is `waitForToken`, bounded by `Start.clientToolTimeoutMs`; `authenticated` sets the token and wakes every hold on that server. A token emits `chat/toolCallAuthResolved` and puts the part back to running; the bound emits nothing and lets the 401 through. `holdWaiters` also makes the session report as waiting while a hold stands.

The Files moved from `handlers.ts` to `opening.ts`, `session.ts`, `context.ts`, `mapping.ts`, `types.ts` and the fixture. The hold belongs where the pass-through is opened, and the contributor is a field on the call every later action reads. `handlers.ts` gained only `settleHolds`, the ending of every hold, beside the settles of the permissions and questions; `abort` and `close` call it there too.

Checks. `agent-acp-held-call.test.ts` passes 4 tests. The first 3 fail on the source before this task, and the stopped-turn case fails on this task's first commit. The agent-acp suite passes 31 files and 429 tests. The sdk suite passes 301 files, 5507 tests and 6 skipped, with this session's askpass variables unset. `pnpm -s typecheck` passes.
