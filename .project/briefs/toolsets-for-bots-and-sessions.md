---
title: Toolsets for bots and sessions
created: 2026-10-23
refs:
  - git://95bb0e663 - the commit of ahpd the facts in *What ahpd has today* were checked at, 2026-12-22
  - https://github.com/ahpio/ahp-review/blob/cef8900/briefs/toolsets.md - where this brief was first written, with Softov's answers of 2026-10-23 and 2026-10-31
  - "[code://packages/server/src/config.ts#L282](../../packages/server/src/config.ts#L282) - `advancedTools`, host-wide, for a plugin tool that declares `advancedPermission`"
  - "[code://packages/server/src/config.ts#L293-L302](../../packages/server/src/config.ts#L293-L302) - `sessionTools` and `sessionToolsProviders`, host-wide"
  - "[code://packages/server/src/config.ts#L636](../../packages/server/src/config.ts#L636) - `eligibleForAutoApproval`, the operator's per-tool ask"
  - "[code://packages/server/src/config.ts#L728](../../packages/server/src/config.ts#L728) - `mcpServers`, the host's map, offered to every session"
  - "[code://packages/sdk/src/types/plugin.ts#L164](../../packages/sdk/src/types/plugin.ts#L164) - `optIn`, a plugin tool offered only to a session whose start request names it"
  - "[code://packages/sdk/src/connectors/actions.ts#L142-L162](../../packages/sdk/src/connectors/actions.ts#L142-L162) - a connector action, checked on every call against the session's binding and owner"
  - "[code://packages/sdk/src/types/policies.ts#L33-L38](../../packages/sdk/src/types/policies.ts#L33-L38) - `PolicyScope`, which a toolset owner and a tool policy would share"
  - https://platform.claude.com/docs/en/managed-agents/tools.md - Claude Managed Agents tools, read 2026-10-31
  - https://platform.claude.com/docs/en/managed-agents/permission-policies.md - the three permission policies, read 2026-10-31
  - https://platform.claude.com/docs/en/managed-agents/mcp-connector.md - `mcp_servers`, read 2026-10-31
  - https://platform.claude.com/docs/en/managed-agents/vaults.md - credentials matched by URL, read 2026-10-31
---

# Toolsets for bots and sessions

A toolset is a named set of tools, such as `email` or `incident`.
A bot, a session or a preset names the toolsets it uses, and that decides which tools its model sees.
Many bots can use one toolset.
Each tool in a set carries whether it is on and how its call is approved.
Who may use a tool and who may approve its call is in [tool-policy.md](tool-policy.md).
Both briefs were written in one pass, so they use one set of words.

## What others do

### VS Code

From VS Code at `a959ba62444` (2026-10-14):

- A tool set is `{ tools, description, icon }`. A user writes them in a `*.toolsets.jsonc` file, and an extension contributes them with `languageModelToolSets`.
- A set's `tools` may name tools or other sets, as a prompt names them.
- A prompt or a custom agent names the tools and sets it uses, by the same names.
- `agentHostToolSetEnablementService.ts` keeps a switch per tool set and per tool for a session type. A tool is on when `tools[toolId] ?? toolSets[setId] ?? true`.
- VS Code applies the switch to the client tools it announces, so the host never sees it.
- AHP has no toolset. One round-trip test uses a `toolsets` config key as an example of an array field, and nothing more.

### Claude Managed Agents

From the Managed Agents docs, read 2026-10-31:

- `mcp_servers` says where each server is: `type: url`, `name` and `url`. It has no auth field, and it gives the agent no tools.
- `tools` holds one toolset per source. `agent_toolset_20260401` covers the eight built-in tools. One `mcp_toolset` per server names it with `mcp_server_name`.
- Every toolset has a `default_config` with `enabled` and `permission_policy`, and a `configs` list that overrides them per tool by `name`.
- `web_fetch` and `web_search` take `allowed_domains` or `blocked_domains`, never both.
- Credentials sit in a vault attached when a session starts, matched to a server by URL.
- `sessions.update` can replace an idle session's `tools` and `mcp_servers`.

| Policy | What it does | Default for |
| --- | --- | --- |
| `always_allow` | The call runs | The built-in toolset |
| `always_ask` | The session pauses until a person confirms the call | An `mcp_toolset` |
| `auto` | The server judges each call, and runs it, refuses it or pauses | Neither |

`enabled: false` turns a tool off. `default_config: { enabled: false }` with a few tools turned on in `configs` is an allow list.

## What ahpd has today

A session's model gets tools from six sources, and each has its own control:

| Source | Who gets it | Control |
| --- | --- | --- |
| The host's session tools | Every session | [`sessionTools`, `sessionToolsProviders`](../../packages/server/src/config.ts#L293-L302), host-wide |
| Artifact tools, `ahp_resource`, `ahp_terminals`, `schedule_wakeup` | Every session | None. They act only on the calling session |
| A plugin's tool (`registerTool`) | Every session | [`advancedTools`](../../packages/server/src/config.ts#L282) host-wide, or [`optIn`](../../packages/sdk/src/types/plugin.ts#L164) for a tool a start request names |
| A connector action | A session with a binding | A bot's or a session's `connectors`, [checked on every call](../../packages/sdk/src/connectors/actions.ts#L142-L162) |
| An MCP server from [`mcpServers`](../../packages/server/src/config.ts#L728) | Every session | None. A header or env value may be a vault `{ "$secret": "<name>" }`, resolved at session start by [`rootServersFor`](../../packages/sdk/src/host/rootservers.ts#L81-L101) |
| A client's tool | Sessions where that client is active | The client decides what it announces |

- [`eligibleForAutoApproval`](../../packages/server/src/config.ts#L636) makes a matched tool ask every time, by `<server>/<tool>` or `<server>/*`.
- A backend has its own lists, such as Claude's `permissions`. ACP and pi have nothing like them.
- A policy limits `model`, `agent` and `computer`, and has no `tool` kind.
- Connector actions are the only tools with a per-session or per-bot choice. Every other source is on or off for the whole host.

## Who writes

- No open branch or pull request touches the config keys, the tool list or the connector bindings, checked 2026-12-22.
- [flows-call-tools-in-bridged-conversations.md](flows-call-tools-in-bridged-conversations.md) defers "per-bot tool scoping" to this brief. A toolset replaces the blanket offer of `@ahpd/messaging` tools there.
- The MCP gateway serves `/mcp/<toolset>`, as answer 5 says. The plan [the host serves its tools at /mcp](../plans/host/20261102-1347-the-host-serves-its-tools-at-mcp/plan.md) left bare `/mcp` serving nothing by default.

## The change

- A toolset is a record with an owner (`host`, `team:` or `user:`), as a connector is, edited live through a channel. A host can also declare toolsets in `config.json`.
- A toolset holds tool names with globs, other toolsets, connector bindings and MCP servers. Skills and instructions stay out.
- It uses VS Code's names: `toolsets`, `description`, and `icon` as a codicon id such as `$(mail)`.
- `tools` takes Claude's per-source blocks: one block per source, each with a `default` and per-tool `configs` (`enabled`, `permission`, domain lists). A set written for VS Code does not read as it is.
- `permission` takes `always_allow`, `always_ask` and `auto`. `always_allow` is host 100's `not-needed`, and `always_ask` is `eligibleForAutoApproval: false`. `auto` is today's behaviour, where the backend and the owner's rules decide.
- A toolset adds tools first. A limit on the host's own tools comes next. A limit on the backend's own tools comes only where the backend can enforce it, and the client is told where it does not hold.
- A bot record, a session's config key and a preset each name toolsets: `"toolsets": ["incident"]`. With none named, a session gets what it gets today.
- The gateway serves one toolset at `/mcp/<toolset>`.
- An edit reaches a running session at its next tool list, as bindings do.

```json
{
  "toolsets": {
    "incident": {
      "description": "Triage and report",
      "icon": "$(flame)",
      "mcpServers": [{ "name": "sentry", "type": "http", "url": "https://mcp.sentry.dev/mcp" }],
      "tools": [
        {
          "source": "builtin",
          "default": { "enabled": true, "permission": "auto" },
          "configs": [
            { "name": "Write", "permission": "always_ask" },
            { "name": "Edit", "enabled": false }
          ]
        },
        { "source": "mcp", "server": "sentry", "default": { "enabled": true, "permission": "always_ask" } }
      ],
      "connectors": { "work": "connectors://ap-resend/account-123" }
    }
  }
}
```

### Answers

From Softov.

| Question | Answer | Date |
| --- | --- | --- |
| Add, limit, or both | Add first. A limit on the host's own tools comes next. A limit on the harness's own tools only where a backend can enforce it, and the client is told where it does not hold. | 2026-10-23 |
| Where toolsets live | Records with an owner (`host`, `team:` or `user:`), like connectors, edited live through a channel. A host can also declare them in `config.json`. | 2026-10-23 |
| What a toolset may hold | Tool names with globs, other toolsets, connector bindings and MCP servers. Skills and instructions stay out. | 2026-10-23 |
| The names | VS Code's: `toolsets`, with `description` and `icon` as a codicon id. `tools` takes Claude's shape. | 2026-10-23 |
| Does the gateway use it | Yes: `/mcp/<toolset>` serves one toolset. | 2026-10-23 |
| A `tool` policy kind | A separate brief. Now written beside this one: [tool-policy.md](tool-policy.md). | 2026-10-23, 2026-12-22 |
| The shape of `tools` | Claude's per-source blocks, each with a default and per-tool `configs`. | 2026-10-31 |
| Brief location | Move both briefs from ahp-review into ahpd's `.project/briefs/`, and work on toolsets and tool policy together. | 2026-12-22 |
| Where an MCP server is declared | "in the toolset, keep the host as the one offered to all sessions." A toolset declares its servers by `name`, `type` and `url`; the host's `mcpServers` map stays for the servers every session gets. | 2026-12-22 |
| A toolset naming approvers | "a toolset does not need to name approvers." A toolset says `always_ask`; who may answer is the operator's, in [tool-policy.md](tool-policy.md). | 2026-12-22 |
| Where an MCP server's token lives | "I think the match by URL is better. We already have a connectors, so having also a connector MCP bridge is good to have. both in that case." A new adapter holds an MCP server's token. The host picks the account whose `url` matches the server, and a toolset may also name one. A `$secret` header stays as today. | 2026-12-22 |
| Which backends enforce a toolset | "pi, cofold and Claude together." ACP gets host tools and whole servers, and the client is told the rest does not hold. | 2026-12-22 |
| Names known late | Yes to the suggestion: match when the tool list is built, an exact name before a glob, the narrowest glob first. One matcher serves toolsets, `eligibleForAutoApproval` and the tool policy. An MCP block defaults to enabled and `always_ask`. A name the server does not offer is a warning. | 2026-12-22 |

## What each backend can enforce

Checked at `95bb0e663` and the libraries it pins.

| Backend | Limit its own tools | Limit MCP tools | Per-tool ask and allow | Live |
| --- | --- | --- | --- | --- |
| pi | pi's `tools` allow list and `excludeTools` take names and `*` globs; ahpd passes only `noTools` and `excludeTools` ([`backend.ts`](../../packages/agent-pi/src/backend.ts#L409-L424)) | Filter the list at [`session.ts`](../../packages/agent-pi/src/session.ts#L1095) | Every call passes [`decide`](../../packages/agent-pi/src/session.ts#L612), which already reads `alwaysAsks` | Next turn |
| cofold | Whole capabilities by `ToolsConfig`; per tool by a capability's `exclude` | Per server; per tool by `exclude` | Every call passes `beforeTool` and the policy; `@cofold/agents` exports `rules({ deny, ask, allow })` with globs ([`turnagent.ts`](../../packages/agent-cofold/src/turnagent.ts#L400-L490)) | Every turn |
| Claude | The SDK's `tools` and `disallowedTools`, fixed per query ([`query.ts`](../../packages/agent-claude/src/session/query.ts#L183-L191)) | The SDK's per-server `tools` with `permission_policy` `always_allow`, `always_ask`, `always_deny` | `canUseTool` sees only what the CLI asks; a `PreToolUse` hook sees every call | Partly: `permissions` and MCP servers live, tool lists on a new query |
| ACP | No | Whole servers only, at session open | Only the `request_permission` calls the agent sends | Host tools only |

- Host and client tools for every backend pass one list, [`offeredTools`](../../packages/sdk/src/host/tooling.ts#L3599-L3627), pushed live.
- [`Start.alwaysAsks`](../../packages/sdk/src/types/agent.ts#L471-L483) is the per-tool ask every backend except ACP already reads. A toolset's `always_ask` can feed it.
- A call a backend marks `confirmed: 'not-needed'` never reaches the host's question. So `always_ask` holds only where the backend asks the host for every call, as pi and cofold do.

## Where an MCP server's token can live

Checked at `95bb0e663`.

- A connector account can hold a token: a field marked `secret` moves to the vault, owned by `host`, `team:` or `user:` ([`channel.ts`](../../packages/sdk/src/connectors/channel.ts#L27-L35)).
- Its secrets are top-level fields only ([`CONNECTOR_SECRETS`](../../packages/sdk/src/channels/owners.ts#L73)), so one secret is one named field, not a map of headers.
- An account needs a registered adapter. No adapter holds a generic token or an MCP server's credentials.
- Only the adapter sees resolved secrets. The host reads them for model providers through `provider?` and `providers()` ([`connectors.ts`](../../packages/sdk/src/types/connectors.ts#L458)), and has no such read for MCP.
- Nothing matches an account to a server by URL, and nothing reads an account at session start.
- The host never refreshes a token. An MCP server's OAuth token from a client stays in memory, per connection.

## Open points

1. **Matching an account by URL.** How a URL is compared: scheme, host, path, trailing slash. Suggestion: a `user:` account wins over a `team:` one, and a `team:` one over `host`. Two accounts at one level are an error, not a guess.
2. **Refresh.** The host refreshes no token. Whether an MCP server's OAuth token from a client is kept in the matched account, so a later session reuses it, is open.
3. **Claude's live changes.** The SDK's `tools` and `disallowedTools` apply to a new query only. Whether `applyFlagSettings` takes `permissions` on a running session is not checked.
