---
title: A Claude session's GitHub MCP sign-in covers ahpapp's composer
status: open
date: 2026-12-07
severity: major
refs:
  - git://5ec92ea8f - the commit of ahpd the facts were checked at
  - "[code://packages/agent-claude/src/mcp.ts#L125-L137](../../packages/agent-claude/src/mcp.ts#L125-L137) - `unsignedRefusal`: a remote server the CLI reports `failed` is asked unsigned, and a 401 or 403 means it needs a sign-in"
  - "[code://packages/agent-claude/src/session/servers.ts#L280-L300](../../packages/agent-claude/src/session/servers.ts#L280-L300) - `discover`: a `failed` GitHub MCP server, with no dynamic client registration, becomes one that needs a sign-in"
  - "[code://packages/agent-claude/src/session/customizations.ts#L495-L520](../../packages/agent-claude/src/session/customizations.ts#L495-L520) - the server's state is `authRequired`, with the resource it published"
  - git://08f7ae2 - ahpapp at the commit checked; `serverAuthPending` in `src/input.ts` draws every live `authRequired` server as a pending sign-in block
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostSessionHandler.ts#L374-L400 - VS Code lists the same servers as `IChatMcpAuthenticationRequiredServer`
---

## Symptom

Softov opened this Claude session in ahpapp on 2026-12-07.
The chat showed a sign-in for `api.githubcopilot.com/mcp`, the GitHub MCP server of his Claude settings.
The sign-in covered the composer, so he could not write in the chat.
The same session in VS Code asked for no sign-in.

## Cause

- The Claude CLI reports the server `failed`: "Incompatible auth server: does not support dynamic client registration".
- ahpd asks the server unsigned, gets a refusal, and publishes the server as `authRequired`, so a client can sign it in.
- ahpapp draws each live `authRequired` server as a pending block in the place of the composer, with one button that opens the sign-in sheet.
- VS Code does not ask in the chat. Its MCP servers panel shows a **Sign In** button on `github-mcp-server`, as Softov saw on 2026-12-07. The button asks which GitHub account to give the server, then opens a page.

## Impact

A session whose settings name a remote MCP server that needs a sign-in cannot be used in ahpapp until that server is signed in. The chat itself does not need the server.

## Workaround

Use the session from VS Code or ahpw, or remove the server from the Claude settings.

## Fix

- **A.** ahpapp draws a server's sign-in as a line above the composer that leaves it usable, and that a person can close.
- **B.** ahpapp blocks the composer only for a tool call that waits on the sign-in (`toolAuthentication`), not for the server's state alone.
- **C.** As VS Code does: ahpapp offers the sign-in on the server's row in its MCP servers list, and never in the composer's place.
ahpapp built **A** and **C** in its #2, merged as `b794b3d` on 2026-12-08: the sign-in is a line above the composer, and the server's row offers Sign in.
Softov, 2026-12-11: the file closes once he checks ahpapp main against this session on his daemon. Nothing changes in ahpd.
