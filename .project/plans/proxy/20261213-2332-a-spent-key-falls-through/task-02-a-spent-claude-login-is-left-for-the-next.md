---
title: A spent Claude login is left for the next
status: done
depends: []
layer: "packages/agent-claude"
refs:
  - "[code://packages/agent-claude/src/logins.ts](../../../../packages/agent-claude/src/logins.ts) - `FAILOVER`, `REFUSED` and `SPENT_REST_MS`"
  - "[code://packages/agent-claude/src/session/logins.ts](../../../../packages/agent-claude/src/session/logins.ts) - the failover and its rest"
  - "[code://packages/agent-claude/test/agent-claude-logins.test.ts](../../../../packages/agent-claude/test/agent-claude-logins.test.ts) - the logins cases"
---

## Objective

A turn that fails with `billing_error` runs on the next login, and the spent login rests.

## Files

- `UPDATE: packages/agent-claude/src/logins.ts` - add `billing_error` to `FAILOVER`, and `SPENT_REST_MS`.
- `UPDATE: packages/agent-claude/src/session/logins.ts` - rest a `billing_error` with no retry time for `SPENT_REST_MS`.
- `UPDATE: packages/agent-claude/test/agent-claude-logins.test.ts` - add the case, and take `billing_error` out of the errors that end the turn.

## Steps

1. Add `billing_error` to `FAILOVER`.
2. Rest the login for 15 minutes when the failure names no retry time.

## Validation

- The logins suite's 43 cases pass.

## Resume

Done.
