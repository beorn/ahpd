---
title: A session signs in to GitHub's MCP server
status: done
depends: [task-01-the-host-offers-githubs-mcp-server.md]
layer: "sdk, agent-claude, agent-acp"
refs:
  - https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/ - the metadata the server's 401 names
  - "[code://packages/sdk/src/tools/server.ts#L176-L195](../../../../packages/sdk/src/tools/server.ts#L176-L195) - the pass-through's refusal hook"
  - "[code://packages/sdk/src/host/handshake.ts#L1083-L1308](../../../../packages/sdk/src/host/handshake.ts#L1083-L1308) - `authenticate`, which takes a token for a session's server"
  - "[code://packages/sdk/src/host/gate.ts#L608-L618](../../../../packages/sdk/src/host/gate.ts#L608-L618) - `ownsSession`"
---

## Objective

A Claude session and an ACP session draw `github-mcp-server` as `authRequired` with GitHub's resource, and the owner's targeted token signs it in.
No other person's token, no token lent for the host's GitHub resource, and no file on disk ever holds the server's token.

## Files

- `UPDATE: packages/sdk/src/host/handshake.ts:1083-1308` - a token for a session's server is taken only from a person who owns the session.
- `CREATE: packages/sdk/test/github-mcp-sign-in.test.ts` - the security cases, through the host with two people.
- `CREATE: packages/agent-acp/test/agent-acp-github-mcp.test.ts` - a fake server that answers as GitHub's does, through the ACP pass-through.
- `UPDATE: packages/agent-claude/test/agent-claude-mcp-sign-in.test.ts` - the same server through Claude's `needs-auth`.
- `UPDATE: packages/sdk/test/users-read-census.test.ts` - the new read of `options.users`, classed as an owner rule.
- `UPDATE: docs/sdk/AHP.md` - `authenticate` says the owner rule.
- `UPDATE: docs/updates/v0_17.md` - one line for the owner rule.

## Steps

1. Send an unsigned `initialize` to the server's URL, and read its `WWW-Authenticate`.
2. Stop and ask Softov when it does not answer 401 with a `resource_metadata`, giving what it answered.
3. Write a fake server that answers 401 with that challenge, and 200 with a bearer.
4. Point `githubMcpServerUrl` at the fake server in each case.
5. Check that an ACP session's row reads `authRequired` with the metadata's resource, and a targeted token makes the call pass.
6. Check the same for a Claude session through its `needs-auth` status.
7. Refuse a targeted token, and skip a session for an untargeted one, when the person does not own the session.
8. Check that a token lent for the host's GitHub resource never reaches the fake server.
9. Check that no log line and no error holds the token, and no file the host wrote does.
10. Fix any other gap the checks find in the sign-in code, in this task.

## Validation

- `packages/sdk/test/github-mcp-sign-in.test.ts`: an ACP session reads `authRequired`, and its owner's targeted token reaches the fake server.
- The same file: the host refuses another person's targeted token, and their untargeted token reaches nothing.
- The same file: a lent GitHub token never reaches the fake server.
- The same file: the log lines and the host's files hold no token.
- The Claude case in `agent-claude-mcp-sign-in.test.ts` passes.
- The sdk, agent-acp and agent-claude suites pass.

## Resume

Done on 2026-12-04.

- GitHub's server answered an unsigned `initialize` with 401 and a `resource_metadata` naming `https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/`.
- `handshake.ts` takes a token for a session's server only from a person who owns the session, by `ownsSession`, on a host with users.
- A target in another person's session is refused in the words of a target that is not there.
- The ACP pass-through and Claude's `needs-auth` needed no change: each draws GitHub's resource and takes the owner's targeted token.
- The ACP case lives in agent-acp, beside the pass-through's other cases, and not in the sdk.
- `github-mcp-sign-in.test.ts` has 5 cases, `agent-acp-github-mcp.test.ts` 2, and the Claude file 1 more; all pass.
- Found in the final run: agent-claude's MCP skills reader dialled the default URL in the Claude case, which now points at a closed loopback port.
- Found on Softov's daemon after #682: the Claude CLI 2.1.325 reports GitHub's server `failed`, not `needs-auth`, so no sign-in was asked for.
- Fixed: a remote server the CLI reports `failed` is asked once with no token, and a 401 or 403 draws it `authRequired`.
- `agent-claude-mcp-sign-in.test.ts` holds the CLI's two recorded failures.
