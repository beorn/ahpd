---
title: A server keeps the host's identity
status: implemented
depends: []
layer: "sdk tools"
refs:
  - "[code://packages/sdk/src/tools/mcpserver.ts#L20-L27](../../../../packages/sdk/src/tools/mcpserver.ts#L20-L27) - the spread order"
---

## Objective

`extra` cannot replace `type`, `id`, `name`, `uri` or `state`.

## Files

- `UPDATE: packages/sdk/src/tools/mcpserver.ts:20-27` - spread `extra` first.
- `UPDATE: packages/sdk/test/` - one case; find the suite with `rg -ln "mcpServerCustomization" packages/sdk/test`.

## Steps

1. Put `...extra` before `type` in the object.
2. Correct the comment on the order.
3. Add a case where `extra` names `id`.

## Validation

- The case keeps the host's `id`.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

- Built on 2026-11-30: `...extra` is spread first, so `type`, `id`, `name`, `uri` and `state` keep the host's values.
- `mcp-server-customization.test.ts` passes through the test queue, 12 cases with 1 new one.
