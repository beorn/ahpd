---
title: One plan for each account, told to each watched session
status: done
depends: []
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/limits.ts#L41-L58](../../../../packages/agent-claude/src/session/limits.ts#L41-L58) - the two stores of a plan today"
  - "[code://packages/agent-claude/src/session/limits.ts#L302-L322](../../../../packages/agent-claude/src/session/limits.ts#L302-L322) - `publish`, which tells only the login's view"
  - "[code://packages/agent-claude/src/session/query.ts#L1106-L1130](../../../../packages/agent-claude/src/session/query.ts#L1106-L1130) - `usageMeta` and `sayMeta`"
  - "[code://packages/agent-claude/src/adapter.ts#L140-L151](../../../../packages/agent-claude/src/adapter.ts#L140-L151) - the login view's own read"
---

## Objective

Every session of one account reads one plan.
A changed plan sends `session/metaChanged` from each watched session of the account, and updates the login's view and the agent's view.

## Files

- `UPDATE: packages/agent-claude/src/session/limits.ts:41-58` - replace `own` with a plan keyed by the config folder; keep a set of the live sessions and of the watched sessions of each key.
- `UPDATE: packages/agent-claude/src/session/limits.ts:302-322` - `publish` calls `sayMeta` of each watched session of the key when the plan text changed.
- `UPDATE: packages/agent-claude/src/session/query.ts:1106-1130` - `sayMeta` reads the plan of the session's key; `watched` adds and removes the session in its key's watched set.
- `UPDATE: packages/agent-claude/src/session.ts` - pass `watched` from the session object to the query.
- `UPDATE: packages/agent-claude/src/adapter.ts:140-151` - `measure` writes its windows into the plan of the login's key.
- `CREATE: packages/agent-claude/test/agent-claude-account-plan.test.ts` - the cases of *Validation*.

## Steps

1. Add `accountKeyOf(ctx)` to `limits.ts`: the login's key as today, or `own\u0000` with the resolved `configDirOf` of the session's env.
2. Replace the `own` map and `plans` map with one map of plans by `accountKeyOf`.
3. Keep the live sessions of each key; add a session on its first read and remove it on dispose.
4. Keep a map from each key to its watched sessions; add and remove them in the session's `watched` method.
5. Move a session to its new key when its `ctx.login` changes on a failover.
6. In `publish`, call each watched session's `sayMeta` when the plan text changed.
7. Write the adapter's `measure` result into the plan of the login's key, through `publish`.
8. Keep each turn's usage `_meta` as the plan was at that turn.
9. Write the cases of *Validation*.

## Validation

- `packages/agent-claude/test/agent-claude-account-plan.test.ts`: two sessions on the CLI's own sign-in, one config folder, show one plan after either one reads.
- The same file: two config folders keep two plans.
- The same file: a read by one session sends `session/metaChanged` from the other only while a client watches the other.
- The same file: a plan that did not change sends nothing.
- The same file: the login view's read reaches the watched sessions of the login.
- `node tools/test-run.mjs packages/agent-claude` passes.

## Resume

