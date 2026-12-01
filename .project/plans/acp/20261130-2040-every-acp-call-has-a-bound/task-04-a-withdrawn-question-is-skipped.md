---
title: A withdrawn question is skipped
status: todo
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/handlers.ts#L755-L775](../../../../packages/agent-acp/src/session/handlers.ts#L755-L775) - the abort of a permission"
---

## Objective

A permission withdrawn by a timeout or by the server is said `skipped`, with no `host_policy` source.

## Files

- `UPDATE: packages/agent-acp/src/session/handlers.ts:766-769` - `reason: 'skipped'` and no `_meta` source.
- `UPDATE: packages/agent-acp/test/` - the owed request suite; find it with `rg -ln "toolRequestBoundMs" packages/agent-acp/test`.

## Steps

1. Change the reason and remove the `DECISION_SOURCE` entry.
2. Check how `confirm(toolCallId, false, undefined, 'host_policy')` labels the call, and give it the same meaning.
3. Change the cases that expect `denied`.

## Validation

- A timed-out and a withdrawn permission each say `skipped`.
- `node tools/test-run.mjs <the suite>` passes.

## Resume
