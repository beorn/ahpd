---
title: An MCP server has a log of its own
domain: host
status: active
priority: low
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/acp/20261130-2040-the-mcp-proxy-lets-go-of-every-call/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-tool-call-and-a-server-say-more.md
  - "[code://packages/sdk/src/host/telemetry.ts#L28-L52](../../../../packages/sdk/src/host/telemetry.ts#L28-L52) - ahpd's OTLP channels: the host's log, traces and metrics"
  - "[code://packages/sdk/src/host/telemetry.ts#L153-L171](../../../../packages/sdk/src/host/telemetry.ts#L153-L171) - `otlp/exportLogs` to each subscribed channel, the pattern to copy"
  - "[code://packages/sdk/src/host/spawn.ts#L1365-L1368](../../../../packages/sdk/src/host/spawn.ts#L1365-L1368) - `proxyServer`, the pass-through an ACP agent reaches an HTTP server by"
  - "[code://packages/sdk/src/tools/server.ts#L668](../../../../packages/sdk/src/tools/server.ts#L668) - `openProxy`, where the proxied traffic passes"
  - "[code://packages/agent-claude/src/session/servers.ts#L264](../../../../packages/agent-claude/src/session/servers.ts#L264) - `mcpServerStatus()`, read for the CLI's servers"
  - "[code://packages/agent-claude/src/session/servers.ts#L608](../../../../packages/agent-claude/src/session/servers.ts#L608) - the status read again"
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - `sdk.d.ts#L1348-L1372` `McpServerStatus`: status and error, no traffic
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/otlp/mcpServerLogsChannel.ts#L6-L50 - the key, the template, and what may not go into it
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/agentHostCustomizationService.ts#L487-L501 - the window subscribes on any connection
---

## Goal

A VS Code window opens an MCP server's output channel and reads what that server did.
For a server whose traffic passes through ahpd, the log holds that traffic.
For a server the Claude CLI runs, the log holds what ahpd can see now: its status changes and its errors.
The log reaches only the client that asked for it, never the host's log or its telemetry.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "mcpServerLogs|mcp-logs" packages/` - nothing.
- The Claude SDK's `McpServerStatus` - a status and an error; no traffic and no stderr of a server the CLI runs.

### Runtime path

```
mcpServer customization _meta['vscode.agentHost/mcpServerLogs'] = ahp-otlp://mcp-logs/<session>/<server>/{level}
client subscribes -> proxied traffic, or the CLI server's status and errors -> otlp/exportLogs to that subscriber only
```

### Gaps

- No MCP server customization advertises a log channel.
- `Not found: a per-server log channel - searched "mcp-logs" in packages/sdk/src`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A server whose traffic ahpd carries advertises the channel and sends its traffic: the ACP pass-through and the host's tools server | Softov, in the brief, 2026-12-01 | 01, 02 |
| A server the Claude CLI runs gets a channel too, with what ahpd can log now: its status changes and its errors from `mcpServerStatus()`; its traffic waits until ahpd can see it | Softov, 2026-12-01: "CLI servers too, in a future we can see about gating those when possible. when not we log what we can" | 01, 03 |
| The records go only to the subscriber, never to the host's log, its OTLP stream, telemetry or an exporter | Softov, in the brief, 2026-12-01 | 01 |
| The template is VS Code's: `ahp-otlp://mcp-logs/<session>/<server>/{level}`, the two segments in base64url | (defaulted: as VS Code's `buildMcpServerLogsChannelTemplate`) | 01 |
| A channel's level filters as the host's own log channel does | (defaulted: the pattern in `telemetry.ts`) | 01 |

## Proposed architecture

- **Data flow** - each source writes records to the server's log in the host. The host sends each record to the connections subscribed to that server's channel at its level.
- **Layer responsibilities** - sdk: the channel, the subscriptions and the proxy's records · agent-claude: the CLI servers' status and errors, and the key on their customizations.
- **Source-of-truth files** - `packages/sdk/src/host/mcplogs.ts` (new), [`code://packages/sdk/src/host/telemetry.ts`](../../../../packages/sdk/src/host/telemetry.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-server-log-channel-is-served](task-01-a-server-log-channel-is-served.md) | done | - |
| [02 - proxied-traffic-reaches-the-log](task-02-proxied-traffic-reaches-the-log.md) | done | 01 |
| [03 - a-cli-server-logs-its-status](task-03-a-cli-server-logs-its-status.md) | done | 01 |

## Risks and tradeoffs

- A record can hold tool arguments, paths and credentials. The proxy's records leave out every request header, as `host/20261202-0142-credentials-stay-out-of-logs` keeps credentials out of logs.
- A CLI server's log is thin until ahpd can see its traffic. The plan says so in the channel's first record.
- Once `pi/20261202-0142-pi-reaches-the-hosts-mcp-servers` runs pi's servers through ahpd, they can feed the same log.

## Resume state

- **Done so far:** planned 2026-12-02 from the brief. Task 01 is done: the channel is served, and a record reaches only its server's subscribers. Task 02 is done: the ACP pass-through and the host's tools server write their traffic to their own channels, and both advertise them. Task 03 is done: the Claude CLI's servers advertise the channel, and it holds their status changes and errors, with a first record that says their traffic is not logged.
- **Next action:** none: every task is done. The plan stays `active`; the reviewer closes it.
- **Open questions:** none.
- **Watch out for:** a server name with `/` must survive the URI; that is why the segments are base64url. The Claude CLI's records are written from `refreshMcp` and `describe`, and no other read.

## Final verification checklist

- [ ] VS Code's output channel of an ACP agent's HTTP server shows its requests and answers at Trace.
- [ ] The channel of a Claude CLI server shows its status changes and errors.
- [ ] The host's log, its OTLP channels and its exporter hold none of these records.
