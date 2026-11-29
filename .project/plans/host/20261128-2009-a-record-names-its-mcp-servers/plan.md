---
title: A record names its MCP servers
domain: host
status: planned
priority: medium
created: 2026-11-28
revalidated: 2026-11-28
refs:
  - git://877b89012 - the last commit that holds the brief `an-agent-record-names-its-mcp-servers.md`
  - "[code://packages/sdk/src/host/spawn.ts#L1263](../../../../packages/sdk/src/host/spawn.ts#L1263) - `ctx.mcpFor`, the servers handed to every session"
  - "[code://packages/sdk/src/types/agent.ts#L419-L441](../../../../packages/sdk/src/types/agent.ts#L419-L441) - `Start.mcpServers`"
  - "[code://packages/server/src/commands/options.ts#L357-L380](../../../../packages/server/src/commands/options.ts#L357-L380) - a root `mcpServers` entry, whose headers are plain strings"
  - https://code.visualstudio.com/docs/copilot/customization/custom-agents - a custom agent names the tools it gets
---

## Goal

An agent record says which of the host's MCP servers its sessions get.
A header of a root MCP server can name a vault value.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A record may list `mcpServers` names; with the list it gets exactly those, without it every one | Softov, 2026-11-28, chose "Per-record MCP servers" | 01 |
| An unknown name fails the session, naming the record and the server | (defaulted: a session short a server is worse than none) | 01 |
| The host narrows the root servers before any backend sees them; client plugin servers still reach the session | (defaulted: every backend gets the same narrowing, and a client chose its plugins) | 01 |
| A root header may be `{ "$secret": "<scope>:<name>" }`, read when the session opens and never written or logged | Softov, 2026-11-28, chose "Per-record MCP servers" | 02 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-record-narrows-the-root-servers](task-01-a-record-narrows-the-root-servers.md) | done | - |
| [02 - a-header-reads-a-vault-value](task-02-a-header-reads-a-vault-value.md) | done | 01 |

## Risks and tradeoffs

- A record that names a server the config later drops fails its sessions. - The error names both.

## Resume state

- **Done so far:** both tasks are built; see [implemented.md](implemented.md).
- **Next action:** review, then the release note in `docs/updates/v0_16.md` at merge.
- **Open questions:** none.
- **Watch out for:** the vault reader for `env` is the one to reuse; do not write a second reader.

## Final verification checklist

- [x] A record gets only the servers it names.
- [x] A header reads a vault value.
- [ ] The sdk and server suites pass, and `check-windows` passes.
