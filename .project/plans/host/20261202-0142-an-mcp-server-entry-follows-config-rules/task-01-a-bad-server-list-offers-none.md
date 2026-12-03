---
title: A bad server list offers none
status: todo
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L505-L517](../../../../packages/sdk/src/agents/channel.ts#L505-L517) - `serverNamesOf`"
  - "[code://packages/sdk/src/agents/channel.ts#L901-L909](../../../../packages/sdk/src/agents/channel.ts#L901-L909) - the put's rule this one matches"
---

## Objective

A stored `mcpServers` value that is not a list of nonempty names offers no server, and the record is logged once.

## Files

- `UPDATE: packages/sdk/src/agents/channel.ts:505-517` - `serverNamesOf` answers `[]` for a list with any value that is not a name.
- `UPDATE: packages/sdk/test/record-mcp-servers.test.ts` - the cases in *Validation*.

## Steps

1. Answer `[]` from `serverNamesOf` when the list holds a value that is not a nonempty string.
2. Log one warning per record that names the record and says its `mcpServers` is not a list of names.
3. Rewrite the function's comment.

## Validation

- `packages/sdk/test/record-mcp-servers.test.ts`: `["github", 3]` and `["github", ""]` offer no server; `["github"]` offers `github`; `"github"` offers none, as today.
- The sdk suite passes.

## Resume

