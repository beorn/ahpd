---
title: A lapsed sign-in leaves the call
status: implemented
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/opening.ts#L236-L252](../../../../packages/agent-acp/src/session/opening.ts#L236-L252) - the return on no token"
---

## Objective

A held call whose token wait ends with no token says `chat/toolCallAuthResolved`, and its part loses `auth` and goes back to `running`.

## Files

- `UPDATE: packages/agent-acp/src/session/opening.ts:242-252` - resolve the auth state on every exit while `ctx.mapping === turn`.
- `UPDATE: packages/agent-acp/test/` - the held-call suite; find it with `rg -ln "toolCallAuthRequired" packages/agent-acp/test`.

## Steps

1. Move the `chat/toolCallAuthResolved` emit and the part reset into one helper.
2. Call it when `waitForToken` answers `undefined`, and in the `catch`, while the turn is the same.
3. Add cases for a timeout and a stop during the wait.

## Validation

- Each case says `chat/toolCallAuthResolved`, and the part has no `auth`.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

- Built on 2026-11-30: `resolved()` emits `chat/toolCallAuthResolved` and clears `auth` when the wait lapses or the hold fails, while the call's turn still runs.
- `agent-acp-held-call.test.ts` passes through the test queue, 4 cases; the bound and stop cases assert the resolution and no `auth` on the part.
