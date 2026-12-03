---
title: The host offers GitHub's MCP server
status: todo
depends: []
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/vscoderootconfig.ts#L188-L194](../../../../packages/sdk/src/vscoderootconfig.ts#L188-L194) - the key"
  - "[code://packages/sdk/src/host/rootservers.ts#L76-L92](../../../../packages/sdk/src/host/rootservers.ts#L76-L92) - the host's servers for one session"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/githubMcpServer.ts#L11-L99 - the name, the tools and the headers
---

## Objective

While `githubMcpServerEnabled` is not `false` and no configured server is GitHub's, a session's servers hold `github-mcp-server`, an `http` server with VS Code's two `X-MCP-*` headers.

## Files

- `UPDATE: packages/sdk/src/host/rootservers.ts:76-92` - the GitHub entry, where *Resume state* question 1 places it.
- `CREATE: packages/sdk/src/host/githubmcp.ts` - the name, the tool lists, the headers and the check for a configured GitHub server.
- `UPDATE: docs/sdk/HOST.md` - the key and the server.
- `CREATE: packages/sdk/test/github-mcp-server.test.ts` - the cases in *Validation*.

## Steps

1. Stop unless Softov has answered *Resume state* questions 1 and 2; record both in *Answers*.
2. Write the name, the six and the further tool names, and the two headers, from VS Code's `githubMcpServer.ts`.
3. Look for `gh` on the host's `PATH` once, to choose the tool list.
4. Leave the entry out when the key is `false`, or a configured server has the same name or URL.
5. Add the entry where question 1's answer places it, with the URL question 2's answer gives.
6. Write the `HOST.md` paragraph.

## Validation

- `packages/sdk/test/github-mcp-server.test.ts`: the key absent or `true` adds the entry, and `false` does not.
- The same file: a configured server at the same URL keeps it out.
- The same file: `X-MCP-Tools` names six tools with `gh` on `PATH`, and more without.
- The sdk suite passes.

## Resume

