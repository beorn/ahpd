---
title: A template signs in with its key
status: done
depends: []
layer: agent-acp
refs:
  - "[code://packages/agent-acp/src/presets.ts#L384-L396](../../../../packages/agent-acp/src/presets.ts#L384-L396) - a template writes `authenticate: { methodId }` alone"
  - "[code://packages/agent-acp/src/plugin.ts#L452-L498](../../../../packages/agent-acp/src/plugin.ts#L452-L498) - a record's own `authenticate` is sent on every session"
---

## Objective

A record made from a template signs in with the row's method only once one of the row's key variables is set.
A record written before this change, whose `authenticate` is the shipped row's method, is read the same way.

## Files

- `UPDATE: packages/agent-acp/src/presets.ts:384-396` - write the row's `fromEnv` beside its `methodId` in a template.
- `UPDATE: packages/agent-acp/src/plugin.ts:452-498` - take `fromEnv` in the schema, and sign in with a conditional `authenticate` only once a variable it names is set.
- `UPDATE: packages/agent-acp/test/agent-acp-presets.test.ts` - a template's sign-in and the records made from it.

## Steps

1. Add `fromEnv`, a list of variable names, to the `authenticate` field of the record schema.
2. Write `authenticate: { methodId, fromEnv }` in each template whose row signs in.
3. Read a record's own `fromEnv`, else the row's when the record names the row's method.
4. Send a conditional `authenticate` only when the record's `env` sets a variable it names.
5. Send it in a machine only when the machine's `env` sets one.
6. Keep an `authenticate` with no `fromEnv` and another method unconditional.

## Validation

- `packages/agent-acp/test/agent-acp-presets.test.ts` holds these cases:
  - A template carries `fromEnv`.
  - A record from it with an empty key sends no sign-in.
  - The same record with its key sends the method.
  - A record with the row's method and no `fromEnv` reads the same.
  - A record sends a custom method always.
- `node tools/test-run.mjs packages/agent-acp/test/agent-acp-presets.test.ts`.

## Resume

Done 2026-12-06.
The record's own `fromEnv` replaces the row's, and an empty list counts as none.
Softov's `antigravity` record, `authenticate: { methodId: "gemini-api-key" }` with an empty `env`, now sends no sign-in until `GEMINI_API_KEY` is set.

