---
title: A token before the CLI starts with it
status: implemented
depends: [task-01-a-named-server-takes-its-token.md, task-02-the-session-lists-the-servers-it-starts.md]
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/query.ts#L526](../../../../packages/agent-claude/src/session/query.ts#L526) - the CLI starts with `ctx.mcpServers`"
  - "[code://packages/agent-claude/src/session/clienttools.ts#L612-L648](../../../../packages/agent-claude/src/session/clienttools.ts#L612-L648) - the re-declare of `ctx.mcpServers`"
---

## Objective

A token that arrives while the session has no CLI query is kept on its server in `ctx.mcpServers`, and the CLI starts with it.

## Files

- `UPDATE: packages/agent-claude/src/session/servers.ts:816-846` - with no query, set the header in `ctx.mcpServers`, keep the server in `signedIn`, and answer `true`.
- `UPDATE: packages/agent-claude/src/session/clienttools.ts:612-648` - a re-declare keeps a header a token set.
- `UPDATE: packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - the case below.

## Steps

1. In `authenticated` with no `ctx.query`, set the `Authorization` header on the named server in `ctx.mcpServers`.
2. Keep that server in `signedIn`.
3. Make the client tools' re-declare keep that header.
4. Add a case under `cliStart: send`: a token sent before the first message is on the server's first request.

## Validation

- The case passes.
- `node tools/test-run.mjs packages/agent-claude` passes, through the queue.

## Resume
