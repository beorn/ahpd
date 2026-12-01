---
title: Small ACP fixes
status: implemented
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/catalog.ts#L181](../../../../packages/agent-acp/src/catalog.ts#L181) - `foundIn`"
  - "[code://packages/agent-acp/src/mapping.ts#L64-L68](../../../../packages/agent-acp/src/mapping.ts#L64-L68) - `glossOf`"
---

## Objective

`foundIn` drops an expired folder, and a blank tool title falls back to the tool's name.

## Files

- `UPDATE: packages/agent-acp/src/catalog.ts:891-893` - drop the folder's entry when its read expires.
- `UPDATE: packages/agent-acp/src/mapping.ts:164` - pass the tool's name or id when the title is blank.
- `UPDATE: packages/agent-acp/test/` - one case each.

## Steps

1. Delete `held`'s entry for the folder when `sharedRead` lets the read go.
2. Use `glossOf(title) || name || toolCallId` at `mapping.ts:164`.
3. Add the two cases.

## Validation

- After the expiry, `foundIn` has no entry for the folder.
- A call titled `"  "` has its tool's name.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

Built on 2026-11-30. `sharedRead` takes a `drop` told once the read's window passes. `rowsInFolder` drops the folder's entry with it, so a record that listed many folders keeps none of their rows. `keptFolder` reads that back for the case. A blank title falls back to the update's `name` and then the call's id. The fallback is `named`, not `name`, because `name` itself falls back to the blank title. The cases are in `agent-acp-catalog.test.ts` and `agent-acp-tool-title.test.ts`.