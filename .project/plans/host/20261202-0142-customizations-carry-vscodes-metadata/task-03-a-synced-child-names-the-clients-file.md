---
title: A synced child names the client's file
status: done
depends:
  - task-02-a-plugins-commands-are-prompts.md
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L1032-L1042](../../../../packages/sdk/src/host/tooling.ts#L1032-L1042) - `childrenAt`, the children of the host's copy"
  - "[code://packages/sdk/src/host/tooling.ts#L195-L196](../../../../packages/sdk/src/host/tooling.ts#L195-L196) - `announced`, which holds the client's plugin URI"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentCustomizationMeta.ts#L95-L106 - `withCustomizationSourceUri`
---

## Objective

Every child of a plugin a client synced, but an MCP server, carries `_meta['vscode.sourceUri']`: the client's file the child came from.

## Files

- `UPDATE: packages/sdk/src/host/tooling.ts:1032-1042` - map each child's path under the host copy to the same path under the announced URI.
- `CREATE: packages/sdk/src/vscode/customizationsourceuri.ts` - `withCustomizationSourceUri(meta, uri)`, as VS Code's helper.
- `UPDATE: packages/sdk/test/` - the client plugin suite; find it with `rg -ln "childrenAt|announced" packages/sdk/test`.

## Steps

1. Read the client's plugin URI from `one.announced.uri`.
2. For each child, take its path relative to the host copy and join it to the client's URI.
3. Set `vscode.sourceUri` on the child's `_meta`, keeping any key it already has.
4. Leave an `mcpServer` child as it is.

## Validation

- A synced plugin's agent, skill, prompt, rule and hook each carry the client's file in `vscode.sourceUri`.
- Its MCP server carries no `vscode.sourceUri`.
- A plugin the host installed itself carries none.

## Resume

Built 2026-12-02.
`withCustomizationSourceUri` lives in `packages/sdk/src/vscode/customizationsourceuri.ts` and keeps every key an open `_meta` bag already has.
`childrenAt` takes each child of the host's copy, strips the copy's URI to get the path, and joins that path to `one.announced.uri`.
An `mcpServer` child is left as it is.
Only a client-synced plugin's children go through `childrenAt`, so a plugin the host installed itself carries no source URI.
Tests: `packages/sdk/test/client-plugins-session.test.ts`, the case "names the client's own file for every child of a synced plugin, but a server".
- Review fix, 2026-12-02: `disk.test.ts` expects the `fields` an agent file now carries. The `_meta` keys were checked against VS Code's `agentCustomizationMeta.ts` at `9f04a0193e28`; its `vscode.chatMode` marks the host's own Ask mode and is not one a file sets.
