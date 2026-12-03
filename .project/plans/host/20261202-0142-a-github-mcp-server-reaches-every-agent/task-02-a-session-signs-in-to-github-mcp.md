---
title: A session signs in to GitHub's MCP server
status: todo
depends: [task-01-the-host-offers-githubs-mcp-server.md]
layer: "agent-claude, agent-acp"
refs:
  - https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/ - the metadata the server's 401 names
  - "[code://packages/sdk/src/tools/server.ts#L129-L148](../../../../packages/sdk/src/tools/server.ts#L129-L148) - the pass-through's refusal hook"
---

## Objective

A Claude session and an ACP session draw `github-mcp-server` as `authRequired` with GitHub's resource, and a client's targeted token signs it in.

## Files

- `CREATE: packages/sdk/test/github-mcp-sign-in.test.ts` - a fake server that answers as GitHub's does, through the ACP pass-through.
- `UPDATE: packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - the same server through Claude's `needs-auth`.

## Steps

1. Send an unsigned `initialize` to the server's URL, and read its `WWW-Authenticate`.
2. Stop and ask Softov when it does not answer 401 with a `resource_metadata`, giving what it answered.
3. Write a fake server that answers 401 with that challenge, and 200 with a bearer.
4. Check that an ACP session's row reads `authRequired` with the metadata's resource, and a targeted token makes the call pass.
5. Check the same for a Claude session through its `needs-auth` status.
6. Fix any gap the checks find in the sign-in code, in this task.

## Validation

- `packages/sdk/test/github-mcp-sign-in.test.ts` and the Claude case pass.
- The agent-acp and agent-claude suites pass.

## Resume

