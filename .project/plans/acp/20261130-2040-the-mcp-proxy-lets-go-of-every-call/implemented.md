---
title: The MCP proxy lets go of every call - implemented
date: 2026-11-30
refs:
  - git://38a4dad24 - the change
  - "[code://packages/sdk/src/tools/server.ts](../../../../packages/sdk/src/tools/server.ts)"
  - "[code://packages/agent-acp/src/session/opening.ts](../../../../packages/agent-acp/src/session/opening.ts)"
  - "[code://packages/sdk/src/tools/mcpserver.ts](../../../../packages/sdk/src/tools/mcpserver.ts)"
---

A proxied call now leaves the endpoint's in-flight set however its answer ends. A clean end, an errored body and a cancelled body all run the same `done`. An upstream that sends no answer is aborted after `clientToolTimeoutMs` and answered with the proxy's own 502. A held ACP call whose token wait ends with no token says `chat/toolCallAuthResolved` and its part loses `auth`. A lapsed sign-in no longer leaves the row asking for one. An MCP server customization keeps the host's `type`, `id`, `name`, `uri` and `state` whatever `extra` carries.

## What was built

- [`code://packages/sdk/src/tools/server.ts`](../../../../packages/sdk/src/tools/server.ts) - `Proxied.timeoutMs`, and a `done` that clears the in-flight entry. Each `send` arms a timer set from `ToolsServerOptions.timeoutMs` or `DEFAULT_CLIENT_TOOL_TIMEOUT_MS`, and lets it go once the answer's headers came. The `TransformStream` runs `flush` and `cancel` on `done`, and the pipe's rejection does too.
- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts) - `resolved` in `holdCall`, which emits `chat/toolCallAuthResolved` and resets the part to `running` with no `auth`. It runs after the token wait, whatever it answered, and in the `catch`.
- [`code://packages/sdk/src/tools/mcpserver.ts`](../../../../packages/sdk/src/tools/mcpserver.ts) - `...extra` spread first, so the identity fields and `state` come after it.
- [`code://packages/sdk/test/tools-proxy.test.ts`](../../../../packages/sdk/test/tools-proxy.test.ts), [`code://packages/agent-acp/test/agent-acp-held-call.test.ts`](../../../../packages/agent-acp/test/agent-acp-held-call.test.ts) and [`code://packages/sdk/test/mcp-server-customization.test.ts`](../../../../packages/sdk/test/mcp-server-customization.test.ts) - the cases for an errored body, a cancelled body and an upstream that never answers. A case covers a body that streams past the bound. Also a lapsed and a stopped hold, and an `extra` that names the identity.

## Verified

- `packages/sdk/test/tools-proxy.test.ts` - 11 tests pass through the test queue, 4 of them new. The errored and cancelled cases check the signal the proxy handed `fetch` was not aborted by `endpoint.close()`, which is the in-flight set's only observable effect. The streaming case reads a body that runs three times the bound and arrives whole.
- `packages/agent-acp/test/agent-acp-held-call.test.ts` - 4 tests pass through the test queue. The bound and stop cases now expect `chat/toolCallAuthResolved` and read the parts of the ended turn from `session.allTurns()`, where `auth` is gone.
- `packages/sdk/test/mcp-server-customization.test.ts` - 12 tests pass through the test queue, 1 new; the key order is `enablement, type, id, name, uri, state`.
- `packages/sdk/test/toolserver.test.ts` (32), `packages/agent-acp/test/agent-acp-token-proxy.test.ts` (6), `packages/agent-acp/test/agent-acp-client-tool.test.ts` (23) and `packages/sdk/test/toolauth.test.ts` (5) pass through the test queue.
- `pnpm typecheck` passes under the typecheck lock.

## Departures from the plan

- An aborted call that already sent its response headers cannot become a 502; its body errors instead, and `done` still runs. The never-answers case, which is the one task 01 names, gets the proxy's 502 because no headers were sent.
- The bound covers the time to the answer's headers. A body that is already streaming is not bounded by it, so a long-lived `GET` stream and a tool call that streams run on.
- Task 02's part check reads the turn after it ended, where a closed call is stored `completed` even when the server failed it. The test therefore asserts the absence of `auth` rather than a `running` status at the instant of the emit.
- The plan's test guidance looked for `inflight` in the proxy suite. The set is private, so the cases observe it through the abort that `close()` would make.

## Left for later

None.
