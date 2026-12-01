---
title: A named server takes its token
status: implemented
depends: []
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/servers.ts#L816-L846](../../../../packages/agent-claude/src/session/servers.ts#L816-L846) - `authenticated`"
---

## Objective

With a CLI running, the server a token names takes the token, whatever the server's state and the token's `resource`.

## Files

- `UPDATE: packages/agent-claude/src/session/servers.ts:816-846` - a named server takes the token without being in `wanted` or `signedIn`.
- `UPDATE: packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - the cases below.

## Steps

1. For a given `server`, find the server by `serverNamed(server)` alone, and drop the `published.resource === resource` check.
2. Keep the check for a token with no named server, which goes to the first waiting server of its resource.
3. Keep the server in `signedIn` under a `Published` with the token's `resource` when it published none.
4. Add a case: a server that connected with no sign-in takes a targeted token.
5. Check in that case that the server's next request has the header.
6. Add a case: that token's expiry and a renewal work as for a server that asked.

## Validation

- Both cases pass, and the existing sign-in cases pass.
- `node tools/test-run.mjs packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` passes, through the queue.

## Resume
