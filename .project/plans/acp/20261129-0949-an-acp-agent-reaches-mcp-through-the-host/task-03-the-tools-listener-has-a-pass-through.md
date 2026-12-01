---
title: The tools listener has a pass-through
status: implemented
depends: [task-02-the-mcp-server-pieces-live-in-the-sdk.md]
layer: "sdk"
refs:
  - git://abfb33748 - beorn's fork: `ToolsServers.openProxy` and `tools-proxy.test.ts`
  - "[code://packages/sdk/src/tools/server.ts#L135](../../../../packages/sdk/src/tools/server.ts#L135) - `ToolsServers`"
  - "[code://packages/sdk/src/tools/server.ts#L394](../../../../packages/sdk/src/tools/server.ts#L394) - `toolServers`"
---

## Objective

`ToolsServers.openProxy` opens `/ahp-mcp/<uuid>` with a token of its own, and forwards each request to one upstream MCP server with the token it holds now.

## Files

- `UPDATE: packages/sdk/src/tools/server.ts:135` - `openProxy` on `ToolsServers`, and the proxy handle with `setToken` and `close`.
- `UPDATE: packages/sdk/src/tools/server.ts:394` - the proxy's routing, header list and answers.
- `UPDATE: packages/sdk/src/types/agent.ts` - `Start.proxyServer`, which hands a backend the pass-through.
- `UPDATE: packages/sdk/src/host/spawn.ts` - `proxyServer` in the start a backend gets, closed with the session.
- `CREATE: packages/sdk/test/tools-proxy.test.ts` - beorn's cases.

## Steps

1. Read `git show abfb33748` in `/github/ahpd`, and copy its shape.
2. Open `/ahp-mcp/<uuid>` with a token of its own, and refuse a request without it.
3. Forward only `accept`, `content-type`, `mcp-session-id`, `mcp-protocol-version` and `last-event-id`, with the current token or else the configured one.
4. Answer only `content-type`, `mcp-session-id`, `mcp-protocol-version` and `cache-control`, and never `WWW-Authenticate`.
5. Refuse a redirect, and tell the caller of a 401 or a 403 with its scope.
6. Abort what is in flight on `close`, and answer 404 after it.
7. Hand `Start.proxyServer` to a backend, and close each proxy with its session.
8. Copy beorn's test cases.

## Validation

- `tools-proxy.test.ts`: the proxy refuses a request without its token.
- `tools-proxy.test.ts`: a token set mid-session reaches the next upstream request.
- `tools-proxy.test.ts`: the proxy tells the caller of a 401 upstream, and refuses a redirect.
- `tools-proxy.test.ts`: after `close`, a request answers 404.
- The sdk suite passes through the test queue.

## Resume

Implemented. `ToolsServers.openProxy` opens `${TOOLS_PREFIX}/<uuid>` with a `randomUUID` token of its own and returns `{ url, token, close }`. `request` checks the proxy map before the serving map, refuses a wrong bearer with 401, and forwards. The forwarded and returned header allow-lists, the redirect refusal, the 401/403 callback and the abort-on-close are beorn's `abfb33748` shape. `Start.proxyServer` is optional. `spawn.ts` closes each opened proxy with the session through `ctx.served`. `tooling.ts` widens `served` to `Array<{ close(): void }>` so a tools endpoint and a proxy share the list. The host's own `host` tools server is untouched.

Two places where the task's wording and beorn's shape differ, resolved for his shape because step 1 says copy it. The Files name `setToken` on the handle; beorn's handle has none, and a renewal reaches the upstream by `ProxyUpstream.tokenNow()` read on every request. The Steps name only a 403's scope. Beorn's later commit `41bf02a30` also carries `resource_metadata` in `UpstreamRefusal.metadataUrl`, which task 04 step 7 needs, so it is here.

Checks. `tools-proxy.test.ts` passes 7 tests, and all 7 fail against the old `server.ts` (no `openProxy`). The sdk suite passes 301 files, 5507 tests and 6 skipped with this session's askpass variables unset; `pnpm -s typecheck` passes. In `spawn.ts` the change is the `proxyServer` block and the `Start` spread only, so the line the other builder changes stays free.
