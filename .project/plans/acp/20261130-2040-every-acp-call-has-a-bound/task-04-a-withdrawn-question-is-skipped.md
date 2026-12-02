---
title: A withdrawn question is skipped
status: implemented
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

Built on 2026-11-30. The abort listener says `chat/toolCallConfirmed` with `reason: 'skipped'` and no `_meta`, and the `DECISION_SOURCE` constant is gone. `confirm` now wraps an `answer` that takes the cancelled reason, so a person's refusal stays `denied` in the snapshot and a withdrawn question is `skipped`. The owed suite expects `skipped` for both the expiring and the withdrawn permission. It reads the timed-out call back from a fresh snapshot as cancelled with `skipped`.