---
title: The host offers GitHub's MCP server
status: done
depends: []
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/vscoderootconfig.ts#L185-L191](../../../../packages/sdk/src/vscoderootconfig.ts#L185-L191) - the key"
  - "[code://packages/sdk/src/host/root.ts#L425-L600](../../../../packages/sdk/src/host/root.ts#L425-L600) - the host's own root keys, where `githubMcpServerUrl` goes"
  - "[code://packages/sdk/src/host/spawn.ts#L1443-L1518](../../../../packages/sdk/src/host/spawn.ts#L1443-L1518) - the host's servers for one session, then the client plugins' over them"
  - "[code://packages/sdk/src/sessions/nested.ts#L1544-L1556](../../../../packages/sdk/src/sessions/nested.ts#L1544-L1556) - the root push to the host inside a machine"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L11-L84 - the name, the tools and the headers
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2911-L2933 - the check for a configured GitHub server
---

## Objective

While `githubMcpServerEnabled` is not `false` and no configured server is GitHub's, the host's servers hold `github-mcp-server`.
It is an `http` server at `githubMcpServerUrl` with VS Code's two `X-MCP-*` headers.
A session in a machine is not offered it.

## Files

- `CREATE: packages/sdk/src/host/githubmcp.ts` - the name, the tool lists, the headers, the URL, the `gh` check and the check for a configured GitHub server.
- `UPDATE: packages/sdk/src/host/spawn.ts:1443-1518` - the entry joins the host's servers before the record narrows them, and leaves when a client plugin's server has its URL.
- `UPDATE: packages/sdk/src/host/root.ts:425-600` - `githubMcpServerUrl` in `ROOT_CONFIG_SCHEMA`.
- `UPDATE: packages/sdk/src/vscoderootconfig.ts:1-60` - the comments name `githubMcpServerEnabled` among the keys this host acts on.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1544-1556` - the host inside a machine is told `githubMcpServerEnabled: false`.
- `UPDATE: docs/sdk/AHP.md` - the two keys and the server.
- `UPDATE: docs/sdk/HOST.md` - the two keys in *Root config*.
- `UPDATE: docs/sdk/TOOLS.md` - the server under *MCP servers*.
- `UPDATE: packages/sdk/src/tools/mcpserver.ts:36` - `fetchable` is exported, the URL rule the key reuses.
- `UPDATE: docs/updates/v0_17.md` - one line for the server and one for the URL key.
- `CREATE: packages/sdk/test/github-mcp-server.test.ts` - the cases in *Validation*.
- `UPDATE: packages/sdk/test/nested-proxy.test.ts` - the push to the host inside a machine.
- `UPDATE: packages/sdk/test/host-tools.test.ts` - the cases about configured servers turn the server off.
- `UPDATE: packages/sdk/test/record-mcp-servers.test.ts` - the same.
- `UPDATE: packages/sdk/test/host-harness.test.ts` - the same.
- `UPDATE: packages/sdk/test/root-config.test.ts` - the schema lists `githubMcpServerUrl`.
- `UPDATE: packages/sdk/test/automations.test.ts` - a run's wait ends at an end state, not at `pending`.
- `UPDATE: packages/agent-pi/test/agent-pi-steering.test.ts` - its hosts turn the server off, so pi dials no GitHub.
- `UPDATE: packages/agent-pi/test/agent-pi-declared.test.ts` - the same.
- `UPDATE: packages/agent-pi/test/agent-pi-fork.test.ts` - the same.
- `UPDATE: packages/agent-pi/test/agent-pi-truncate.test.ts` - the same.

## Steps

1. Record Softov's two answers of 2026-12-04 in *Answers*.
2. Write the name, the six and the further tool names, and the two headers, from VS Code's `githubMcpServer.ts`.
3. Look for `gh` on the host's `PATH` once, with `onPath` and VS Code's `findExecutable` rules, to choose the tool list.
4. Read `githubMcpServerUrl` from root config.
5. Use the default for a value that is not `https:` or loopback `http:`.
6. Compare server URLs as VS Code's `normalizeCodexMcpResourceUrl` does.
7. Add the entry to the host's servers in `spawn.ts`.
8. Leave it out when the key is `false` or a configured server has its name or its URL.
9. Remove the entry after `mcpFor` when a client plugin's server has its URL.
10. Push `githubMcpServerEnabled: false` to the host inside a machine before its create.
11. Declare `githubMcpServerUrl` in `ROOT_CONFIG_SCHEMA`.
12. Write the docs and the release notes.

## Validation

- `packages/sdk/test/github-mcp-server.test.ts`: the key absent or `true` hands the entry, and `false` hands nothing.
- The same file: a configured server of the same name or at the same URL keeps it out.
- The same file: a client plugin's server at the URL keeps it out.
- The same file: `X-MCP-Tools` names six tools with `gh` on `PATH`, and more without.
- The same file: `githubMcpServerUrl` moves the entry, and a value that is not `https:` leaves the default.
- The same file: a record that names other servers is not handed it.
- `packages/sdk/test/nested-proxy.test.ts`: the host pushes `githubMcpServerEnabled: false` to the host inside a machine.
- The sdk suite passes.

## Resume

Done on 2026-12-04.

- `packages/sdk/src/host/githubmcp.ts` holds the server's name, VS Code's tool lists and headers, the URL rule and the check for a configured GitHub server.
- `spawn.ts` adds the entry before the record narrows the host's servers, and removes it after `mcpFor` when a client plugin's server is at its URL.
- A record that names `github-mcp-server` while the host holds none is not refused for it.
- A `githubMcpServerUrl` must pass `fetchable`, the rule `protectedResource` already used.
- The nested proxy pushes `githubMcpServerEnabled: false` to the host inside a machine before its create.
- Found: four agent-pi test files reached GitHub through the host's new default; their hosts now turn the server off.
- Found: an automation test waited for "not running", which a `pending` run passed; it now waits for an end state.
- `github-mcp-server.test.ts` has 9 cases, and every changed test file passes.
- The agent-pi, agent-acp, agent-claude and agent-cofold suites pass. Two server cases failed under load and pass alone.
