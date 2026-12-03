---
title: A proxy failure names its server
status: done
depends: []
layer: "sdk, agent-acp"
refs:
  - "[code://packages/sdk/src/tools/server.ts#L129-L148](../../../../packages/sdk/src/tools/server.ts#L129-L148) - `ProxyUpstream`"
  - "[code://packages/sdk/src/tools/server.ts#L269-L383](../../../../packages/sdk/src/tools/server.ts#L269-L383) - the failures that say \"The upstream MCP server\""
  - "[code://packages/agent-acp/src/session/opening.ts#L278-L299](../../../../packages/agent-acp/src/session/opening.ts#L278-L299) - `proxyOf`"
---

## Objective

`ProxyUpstream` carries the server's name, and agent-acp passes it.
Every failure of the pass-through names the server, or its URL host when it has no name.

## Files

- `UPDATE: packages/sdk/src/tools/server.ts:129-148` - `ProxyUpstream.name`, optional.
- `UPDATE: packages/sdk/src/tools/server.ts:269-383` - each failure text names the server.
- `UPDATE: packages/agent-acp/src/session/opening.ts:278-299` - `proxyOf` passes `name`.
- `UPDATE: packages/sdk/test/tools-proxy.test.ts` - the cases in *Validation*.

## Steps

1. Add `name?: string` to `ProxyUpstream`.
2. Write one helper that answers the name, else the URL's host.
3. Use it in each failure text in place of "The upstream MCP server".
4. Pass `name` from `proxyOf`.

## Validation

- `packages/sdk/test/tools-proxy.test.ts`: an unreachable upstream named `github` answers a message with `github`; one with no name answers with its host.
- The agent-acp suite passes.

## Resume

Built on 2026-12-02.
`ProxyUpstream` takes an optional `name`, and `proxyOf` passes the one it already knows.
`upstreamLabel` answers the name, else the URL host, else the URL as written when it cannot be read.
Every pass-through failure uses it: unreachable, redirect, a body that stopped, the idle bound and the cap.
`tools-proxy.test.ts` names one upstream `github` for the timeout case and for the unreachable case, and the no-name case answers with the host.

