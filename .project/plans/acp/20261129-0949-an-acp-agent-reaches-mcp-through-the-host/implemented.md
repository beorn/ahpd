---
title: An ACP agent reaches MCP through the host - implemented
date: 2026-11-29
refs:
  - git://53af7c246 - the last code commit of tasks 01 to 04
  - "[code://packages/sdk/src/tools/mcpserver.ts](../../../../packages/sdk/src/tools/mcpserver.ts)"
  - "[code://packages/sdk/src/tools/server.ts](../../../../packages/sdk/src/tools/server.ts)"
  - "[code://packages/agent-acp/src/session/opening.ts](../../../../packages/agent-acp/src/session/opening.ts)"
  - "[code://packages/agent-acp/src/session.ts](../../../../packages/agent-acp/src/session.ts)"
---

An ACP agent reaches each configured HTTP MCP server through the host. The host adds the session's newest token on every request, so a renewal applies without a reconnect and an expiry stops. Each configured server is an `mcpServer` customization a client can sign in to, and a refused token reads `authRequired`. A `tools/call` the upstream refuses with a 401 is held when its request names an open ACP call in `params._meta.callId`. The call reads `auth-required`, and a token sends the same request again. A stopped turn or a closed session ends a hold, so its request gets the 401. A machine that cannot reach the daemon gets its server direct, with a log line that a renewal will not reach it. `protectedResource` and the customization builder are shared from the sdk, and agent-claude uses them too.

## What was built

- [`code://packages/sdk/src/tools/mcpserver.ts`](../../../../packages/sdk/src/tools/mcpserver.ts) - `protectedResource` and `mcpServerCustomization`, with one id expression for both backends.
- [`code://packages/sdk/src/tools/server.ts`](../../../../packages/sdk/src/tools/server.ts) - `ToolsServers.openProxy`, the `/ahp-mcp/<uuid>` pass-through with its own token, header allow-lists, no redirect, a 401/403 callback, a hold on a named `tools/call` and a close.
- [`code://packages/sdk/src/types/agent.ts`](../../../../packages/sdk/src/types/agent.ts), [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) and [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - `Start.proxyServer`, opened per session and closed with it.
- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts) - `publishServers`, `signInNeeded`, `proxyOf`, `holdCall` and `waitForToken`; `serversFor` hands the pass-through or the direct server.
- [`code://packages/agent-acp/src/session.ts`](../../../../packages/agent-acp/src/session.ts), [`code://packages/agent-acp/src/session/context.ts`](../../../../packages/agent-acp/src/session/context.ts), [`code://packages/agent-acp/src/mapping.ts`](../../../../packages/agent-acp/src/mapping.ts) and [`code://packages/agent-acp/src/types.ts`](../../../../packages/agent-acp/src/types.ts) - `authenticated`, `expired`, the per-session maps, `holdWaiters`, `ctx.published()`, and the MCP contributor a late ready may add.
- [`code://packages/agent-acp/src/session/handlers.ts`](../../../../packages/agent-acp/src/session/handlers.ts) - `settleHolds`, which ends every hold with no token, called by `abort` and `close` beside `settleElicitations`.
- [`code://packages/agent-acp/README.md`](../../../../packages/agent-acp/README.md) and [`docs/updates/v0_16.md`](../../../../docs/updates/v0_16.md) - what an ACP session gets for a configured server.
- [task-01-a-held-request-is-matched-to-its-call.md](task-01-a-held-request-is-matched-to-its-call.md) - the measured answer rather than code.

## Verified

- `packages/sdk/test/mcp-server-customization.test.ts` - 11 tests pass, and the file fails to collect on the old sdk.
- `packages/sdk/test/tools-proxy.test.ts` - 7 tests pass, and all 7 fail on the old `server.ts`.
- `packages/agent-acp/test/agent-acp-token-proxy.test.ts` - 6 tests pass, and all 6 fail on the old bridge.
- `packages/agent-acp/test/agent-acp-targeted-token.test.ts` - 2 tests pass, and both fail on the old bridge.
- `packages/agent-acp/test/agent-acp-held-call.test.ts` - 4 tests pass. The first 3 fail on the source before the hold, and the stopped-turn case fails on the hold's first commit.
- The agent-acp suite: 31 files, 429 tests pass.
- The agent-claude suite: 76 files, 755 tests pass.
- The sdk suite: 301 files, 5507 tests pass and 6 are skipped, with this session's askpass variables unset.
- `pnpm -s typecheck` passes.

## Departures from the plan

- Task 05 holds only a request whose `params._meta.callId` names an open call. Qwen sends no call id, so its refused calls are answered with the 401 as before.
- Task 05's hold lives in `opening.ts`, `session.ts`, `context.ts`, `mapping.ts`, `types.ts` and the fixture, not `handlers.ts`. The hold belongs where the pass-through is opened, and the contributor is a field every later action reads. `handlers.ts` holds only `settleHolds`, the ending every settle shares.
- Task 03's handle has no `setToken`. `ProxyUpstream.tokenNow()` is read on every request, and the refusal carries `metadataUrl` for task 04.
- Beorn's three `agent-acp-catalog.test.ts` cases are not added. The plan's Files name only the two new test files, whose cases cover publication.

## Left for later

- An ACP agent that sends no call id on its MCP request cannot have a refused call held. That is Qwen today; ACP 1.8.0 carries no field to match on.
