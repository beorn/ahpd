---
title: An ACP agent uses the pass-through
status: implemented
depends: [task-03-the-tools-listener-has-a-pass-through.md]
layer: "agent-acp"
refs:
  - git://41bf02a30 - beorn's fork: agent-acp hands the pass-through, and takes renewals and expiries
  - git://83c7da1b4 - beorn's fork: each configured server is an `mcpServer` customization
  - "[code://packages/agent-acp/src/session/opening.ts#L126-L150](../../../../packages/agent-acp/src/session/opening.ts#L126-L150) - `serversFor`"
  - "[code://packages/sdk/src/types/session.ts#L954-L968](../../../../packages/sdk/src/types/session.ts#L954-L968) - `authenticated` and `expired`"
---

## Objective

An ACP session hands its agent each configured HTTP MCP server as the host's pass-through.
It takes `authenticated` and `expired`, and publishes each server as an `mcpServer` customization.

## Files

- `UPDATE: packages/agent-acp/src/session/opening.ts:126-150` - `serversFor` hands the pass-through's URL and token for each HTTP server, and the server direct where the daemon cannot be reached.
- `UPDATE: packages/agent-acp/src/session.ts` - `authenticated` and `expired`.
- `UPDATE: packages/agent-acp/src/session/context.ts` - the proxies and their servers, per session.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - the customizations, through the shared builder.
- `CREATE: packages/agent-acp/test/agent-acp-token-proxy.test.ts` - beorn's renewal and expiry cases.
- `CREATE: packages/agent-acp/test/agent-acp-targeted-token.test.ts` - beorn's customization and targeted-token cases.
- `UPDATE: packages/agent-acp/README.md` - what an ACP agent gets for a configured MCP server.
- `UPDATE: docs/updates/v0_16.md` - one line in the newest section, under ACP.

## Steps

1. Read `git show 41bf02a30 83c7da1b4` in `/github/ahpd`.
2. Open a pass-through for each configured HTTP server, and hand the agent its URL and token.
3. Hand the server direct where the machine cannot reach the daemon, and log that a renewal will not reach it.
4. Keep the host's own `host` server as it is.
5. Take `authenticated`, and set the token on the server's pass-through.
6. Take `expired`, drop the token, and move the server to `authRequired` with reason `expired`.
7. Move a server whose upstream answered 401 or 403 to `authRequired`, with its metadata read once.
8. Publish each configured server as a customization with a stable id, `starting` until the open answers and `ready` after.
9. Copy beorn's cases onto ahpd's fixtures.

## Validation

- `agent-acp-token-proxy.test.ts`: a renewal reaches the stub server on the next request.
- `agent-acp-token-proxy.test.ts`: an expiry stops the token, and the server reads `expired`.
- `agent-acp-targeted-token.test.ts`: the session takes a targeted token for a configured server, and does not answer -32602.
- The sdk, agent-acp and agent-claude suites pass through the test queue.

## Resume

Implemented from beorn's `83c7da1b4` and `41bf02a30`.

`opening.ts` now exports `publishServers`, `serverNames` and `signInNeeded`, and keeps `proxyOf` private. `publishServers` builds each customization through `mcpServerCustomization` with the name-derived id `acp-internal:/mcp/<name>#mcp=<name>` and emits `session/customizationsChanged`. `signInNeeded` reads the server's RFC 9728 metadata once through `protectedResource`, from the challenge's `resource_metadata` URL when it named one. It then publishes `authRequired` with the challenge's scopes, else the metadata's `scopes_supported`. `proxyOf` opens `Start.proxyServer` once per name, hands it `tokenNow` from the session's `serverTokens`, and on a `refused` callback drops the token. It says `insufficientScope` for a 403 that named a scope, and `required` otherwise.

`serversFor` gained `leftOut` and `proxied`, plus a `reachedFrom` helper shared with the host's own server. A configured HTTP server is handed the pass-through's URL and its own bearer token; the configured headers stay upstream. A machine that cannot reach the daemon gets the configured server direct, with beorn's line that a renewed token will not reach it. The call site publishes `starting` before `session/new`, `session/load` or `session/resume`, and `ready` after it, before `onHandshake`. One this ACP server could not take is published as `error` with `mcpServerFailed`. The host's own `host` server is unchanged.

`session.ts` takes `authenticated` and `expired`. `authenticated` names a server by the id the session published, and answers false for one with no pass-through. It stores the token under the server's name and moves `authRequired` to `ready`. `expired` drops the token and says `authRequired` with reason `expired`. The context holds `servers`, `published`, `proxies`, `serverTokens` and `resources`. `Session.customizations`, the session state and `handlers.ts` publish through `ctx.published()`, so seeds, servers and commands stay in one order.

`agent-acp-token-proxy.test.ts` has beorn's 6 cases. They cover the pass-through handed instead of the server, and a renewal reaching the next request with no reconnect. The rest are a 401 with named metadata, a 403 with a scope, an expiry, and a pass-through kept across a dead server. `agent-acp-targeted-token.test.ts` has beorn's 2 cases. The refusal case also asserts the session published `desk`, so it fails on the old code rather than passing as a control. All 8 tests fail against the old `session.ts`, `opening.ts`, `context.ts` and `handlers.ts`. 6 fail with no pass-through or no `authenticated`, and 2 with no published server.

Beorn's three `agent-acp-catalog.test.ts` cases are not added. The task's Files name only the two new test files, and the publication cases are covered by `agent-acp-targeted-token.test.ts`. `packages/agent-acp/README.md` and `docs/updates/v0_16.md` gained one paragraph and one line under ACP.

Checks. `agent-acp` passes 30 files and 426 tests, and `agent-claude` 76 files and 755 tests. `sdk` passes 301 files, 5507 tests and 6 skipped with this session's askpass variables unset. `pnpm -s typecheck` passes. `wire.jsonl` is untouched.
