---
title: An MCP server entry follows the config's rules
domain: host
status: active
priority: low
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-rest-of-an-mcp-tokens-lifetime.md, whose config part this plan covers
  - "[code://packages/sdk/src/agents/channel.ts#L505-L517](../../../../packages/sdk/src/agents/channel.ts#L505-L517) - `serverNamesOf` keeps the names in a stored list and drops anything else"
  - "[code://packages/sdk/src/agents/channel.ts#L901-L909](../../../../packages/sdk/src/agents/channel.ts#L901-L909) - a put refuses a list that holds a value that is not a name"
  - "[code://packages/sdk/src/host/rootservers.ts#L39-L66](../../../../packages/sdk/src/host/rootservers.ts#L39-L66) - `readHeaders`, the scope check and the vault read a `stdio` `env` copies"
  - "[code://packages/sdk/src/host/rootservers.ts#L76-L92](../../../../packages/sdk/src/host/rootservers.ts#L76-L92) - `rootServersFor` passes a `stdio` server as it is"
  - "[code://packages/sdk/src/types/agent.ts#L25-L72](../../../../packages/sdk/src/types/agent.ts#L25-L72) - `StdioMcpServer` and `ConfiguredMcpServer`: only an `http` server's headers take a `SecretRef`"
  - "[code://packages/server/src/commands/options.ts#L373-L394](../../../../packages/server/src/commands/options.ts#L373-L394) - `mcpServerSchema`: an `env` value only a string"
  - "[code://packages/server/src/commands/options.ts#L397-L412](../../../../packages/server/src/commands/options.ts#L397-L412) - `headersProblem`, the check an `env` copies"
---

## Goal

A record's `mcpServers` and a `stdio` server's secrets follow the rules the rest of the config has.
A stored list that is not a list of names offers no server, and a `stdio` server's `env` may name a vault secret.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`, after the built plan `host/20261128-2009-a-record-names-its-mcp-servers`.

### Searches performed

- `rg "serverNamesOf" packages/sdk/src` - read when a session opens; a mixed list keeps its names.
- `rg "secretRef" packages/sdk/src/host/rootservers.ts` - headers only.

### Runtime path

```
config.json mcpServers -> options.ts schema and checks -> host option
  -> spawn.ts rootServersFor(record's names) -> headers and env read from the vault -> Start.mcpServers
```

### Gaps

- A hand-written list such as `["github", 3]` offers `github`, where a put would refuse it.
- A `stdio` server whose `env` names `{ "$secret": ... }` fails the schema and is skipped with a warning.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A stored `mcpServers` list that holds anything but names offers no server, as a value that is not a list does | Softov, 2026-12-01, on the brief's change | 01 |
| A `stdio` server's `env` value may be `{ "$secret": "<name>" }`, checked and read as a header's secret is, when the session opens | Softov, 2026-12-01, on the brief's change | 02 |
| A bad stored list is logged once per record | (defaulted: a record that offers nothing says why) | 01 |

## Proposed architecture

- **Data flow** - an `env` value goes the way a header does: schema, start check, scope check, vault read at session open.
- **Event flow** - none new.
- **State flow** - none new.
- **Layer responsibilities** - sdk: the read and the type · server: the schema and the start check.
- **Source-of-truth files** - [`code://packages/sdk/src/host/rootservers.ts`](../../../../packages/sdk/src/host/rootservers.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-bad-server-list-offers-none](task-01-a-bad-server-list-offers-none.md) | done | - |
| [02 - a-stdio-env-reads-a-vault-secret](task-02-a-stdio-env-reads-a-vault-secret.md) | done | - |

## Risks and tradeoffs

- `host/20261202-0142-the-root-config-catches-up-with-vscode` may change the `mcpServers` shape - this plan changes only the `env` value.
- `host/20261202-0142-an-mcp-answer-is-bound-to-its-last-byte` adds fields to the same `mcpServerSchema` - different properties.
- A hand-written mixed list that offered some servers now offers none - the log line names the record.

## Resume state

- **Done so far:** task 01, a bad server list offers none; task 02, a `stdio` server's env reads a vault secret.
- **Next action:** none: every task is done, awaiting the reviewer's final verification.
- **Open questions:** none.
- **Watch out for:** the server's own `env` reaches the process the agent starts; it is read for the session's owner and team, as headers are.

## Final verification checklist

- [ ] A stored list `["github", 3]` offers no server and logs why.
- [ ] A `stdio` server with `env: { "TOKEN": { "$secret": "host:t" } }` starts with the vault's value.
- [ ] The sdk and server suites pass.
