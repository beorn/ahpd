---
title: Approvals follow VS Code
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/approvals-follow-vscode.md
  - "git://9c22f1297800 - VS Code: Allow Once is the first option of the fallback confirmation"
  - "git://087d768730a4 - VS Code: a change of permissions approves the pending confirmations it now allows"
  - "git://53f9a544ee78 - VS Code: a fetch grant keeps the host and the port"
  - "git://0ad0170ab342 - VS Code: `Mcp` rules, with the MCP server and tool names on a request"
  - "[code://packages/sdk/src/host/permissions.ts#L32-L43](../../../../packages/sdk/src/host/permissions.ts#L32-L43) - `CONFIRMATION_OPTIONS`, with the session grant first"
  - "[code://packages/sdk/src/host/permissions.ts#L563-L580](../../../../packages/sdk/src/host/permissions.ts#L563-L580) - the scoped options, Allow Once first already"
  - "[code://packages/sdk/src/host/permissions.ts#L660-L668](../../../../packages/sdk/src/host/permissions.ts#L660-L668) - the fetch grant, from `url.hostname`; a scheme other than https is kept already"
  - "[code://packages/sdk/src/access/permissionrules.ts#L224-L242](../../../../packages/sdk/src/access/permissionrules.ts#L224-L242) - a `WebFetch` rule with no port matches the default port only"
  - "[code://packages/sdk/src/host/chatactions.ts#L2270-L2330](../../../../packages/sdk/src/host/chatactions.ts#L2270-L2330) - an answer keeps a grant or turns on Allow All, and asks nothing else again"
  - "[code://packages/sdk/src/host/spawn.ts#L647-L655](../../../../packages/sdk/src/host/spawn.ts#L647-L655) - `mcpToolName`, what follows the last `__`"
  - "[code://packages/sdk/src/host/spawn.ts#L694-L725](../../../../packages/sdk/src/host/spawn.ts#L694-L725) - a question decided once, inline, with nothing kept"
  - "[code://packages/sdk/src/types/session.ts#L791](../../../../packages/sdk/src/types/session.ts#L791) - `confirm`, which every backend implements"
  - "[code://packages/agent-claude/src/kinds.ts#L54-L55](../../../../packages/agent-claude/src/kinds.ts#L54-L55) - Claude names a server's tool `mcp__<server>__<tool>`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/sessionPermissions.ts#L74-L83 - the fallback options, Allow Once first
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentSideEffects.ts#L1852-L1910 - the pending confirmations, checked one at a time
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgentSession.ts#L1361-L1373 - `mcpToolName`, the tool name less `mcp__<server>__`
---

## Goal

ahpd's tool approvals take the four fixes VS Code made after 0.16.
The default button of a fallback question approves one call only.
A grant or Allow All approves the waiting questions it now covers.
A fetch grant keeps its port, and an `Mcp(<server>/<tool>)` rule matches a tool whose name holds `__`.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "mcp__" packages/agent-*/src` - only agent-claude builds `mcp__<server>__<tool>`; agent-acp uses the agent's name; pi and cofold set client contributors only.
- `rg "confirm\(" packages/sdk/src/host` - the host answers any backend's question through `confirm`.

### Runtime path

```
grant / Allow All / config change -> each waiting question of this host, one at a time -> its kept approval against the rules now
-> allowed: confirm(toolCallId, true, undefined, 'host_policy'); managed, client tool, needs a person: stays
```

### Gaps

- The fallback options list Allow in this Session first.
- No code checks the waiting questions after a grant.
- A fetch grant drops the port.
- `mcpToolName` cuts at the last `__`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The fallback options list Allow Once, then Allow in this Session, then Skip, and the comment says so | Softov, 2026-12-01, in the brief | 01 |
| A root, session or chat config change checks each waiting question of this host again | Softov, 2026-12-01, in the brief | 02 |
| A waiting question that a rule or Allow All now allows is approved, as policy approves it | Softov, 2026-12-01, in the brief | 02 |
| A managed ask, an ask that needs a person and a client tool's question stay waiting | Softov, 2026-12-01, in the brief | 02 |
| A managed ask that an ask rule made keeps waiting after a grant | Softov, 2026-12-01: "It keeps waiting (Recommended)" | 02 |
| A newer config change stops a check in flight | Softov, 2026-12-01, in the brief | 02 |
| A fetch grant and its label use `url.host` | Softov, 2026-12-01, in the brief | 03 |
| `mcpToolName` is the tool name less `mcp__<server>__`, with the server written as the Claude SDK writes it | Softov, 2026-12-01, in the brief | 04 |
| A kept grant of any scope, session, person or host, starts the check, as does Allow All | (defaulted: a person's grant changes no config, and the brief's goal names every grant) | 02 |
| An approval made by the check carries `decisionSource: 'host_policy'` | (defaulted: as `git://087d768730a4`) | 02 |
| The host keeps each waiting question's approval, so the check can read it again | [code://packages/sdk/src/host/spawn.ts#L694-L725](../../../../packages/sdk/src/host/spawn.ts#L694-L725) | 02 |
| The server name in the prefix has each character outside `[a-zA-Z0-9_-]` written `_`, and exactly one server must match | (defaulted: as `git://0ad0170ab342`) | 04 |
| A name with no such prefix keeps today's answer | (defaulted: agent-acp's names come from the agent) | 04 |
| A scheme other than https stays in the grant, as today | [code://packages/sdk/src/host/permissions.ts#L660-L668](../../../../packages/sdk/src/host/permissions.ts#L660-L668) | 03 |

## Proposed architecture

- **Data flow** - each waiting question of this host keeps its `asked` approval and its backend's `confirm`.
- **Event flow** - a config change or a kept grant starts one check per chat, which a newer change cancels.
- **State flow** - the kept approvals live while the question waits, and leave when it is answered.
- **Layer responsibilities** - sdk host: options, the check, the fetch grant, the MCP name.
- **Source-of-truth files** - [`code://packages/sdk/src/host/permissions.ts`](../../../../packages/sdk/src/host/permissions.ts), [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - allow-once-is-the-first-option](task-01-allow-once-is-the-first-option.md) | done | - |
| [02 - a-grant-approves-the-calls-it-covers](task-02-a-grant-approves-the-calls-it-covers.md) | done | - |
| [03 - a-fetch-grant-keeps-its-port](task-03-a-fetch-grant-keeps-its-port.md) | done | - |
| [04 - an-mcp-tool-keeps-its-underscores](task-04-an-mcp-tool-keeps-its-underscores.md) | done | - |

## Risks and tradeoffs

- [a-folder-ask-rule-outranks-allow-all](../20261202-0142-a-folder-ask-rule-outranks-allow-all/plan.md) changes the same spawn.ts block. Build it first, so task 02's tests hold an ask-rule question.
- A grant kept before this change, as `WebFetch(http://localhost)`, still matches the default port only.

## Resume state

- **Done so far:** tasks 01 through 04.
- **Next action:** Softov's review. The reviewer ran the sdk, agent-claude, agent-acp, server and computer suites on 2026-12-02, and all pass. The option order was checked against VS Code at `9f04a0193e28`.
- **Open questions:** none.
- **Watch out for:** a backend's own question that the host never shaped has no kept approval; the check leaves it waiting.

## Final verification checklist

- [ ] A fallback question's first option is Allow Once.
- [ ] Allow in this Session for `Read` approves the other waiting `Read` questions of that session.
- [ ] A grant for `http://localhost:3000/x` matches `http://localhost:3000/y`.
- [ ] `Mcp(srv/get__item)` matches `mcp__srv__get__item`.
