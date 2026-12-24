---
title: The gateway falls through on a spent key
status: done
depends: []
layer: "packages/server"
refs:
  - "[code://packages/server/src/proxy/listener.ts](../../../../packages/server/src/proxy/listener.ts) - `spentUntil`, `restingUntil` and the candidate loop"
  - "[code://packages/server/src/proxy/dialects.ts](../../../../packages/server/src/proxy/dialects.ts) - `ERROR_TYPES`"
  - "[code://packages/server/test/proxy-forward.test.ts](../../../../packages/server/test/proxy-forward.test.ts) - the forward cases"
---

## Objective

A spent refusal sends the call to the next candidate, and the spent connector rests and is tried last.

## Files

- `UPDATE: packages/server/src/proxy/listener.ts` - add `spentUntil`, `SPENT_REST_MS`, the rests and the fallthrough.
- `UPDATE: packages/server/src/proxy/dialects.ts` - map 402 to `billing_error`.
- `UPDATE: packages/server/test/proxy-forward.test.ts` - add the spent cases.

## Steps

1. Read a 402, or a 401 or 403 with `error.metadata.limit_source`, as spent.
   Its rest ends at `resets_at`, `retry-after` or 15 minutes.
2. Order the resting connectors after the others, and end a rest on an answer.
3. Answer 402 `billing_error` with a `retry-after` when the last candidate is spent, or stream the provider's answer under `passthrough`.

## Validation

- `proxy-forward.test.ts` has 6 new cases, and its 32 pass.

## Resume

Done.
