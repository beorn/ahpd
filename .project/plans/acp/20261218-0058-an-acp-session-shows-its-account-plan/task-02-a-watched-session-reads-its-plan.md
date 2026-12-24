---
title: A watched ACP session reads its plan on open, at turn end and on a timer
status: done
depends: [task-01-a-session-reads-its-account-plan.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/facts.ts#L89-L100](../../../../packages/agent-acp/src/facts.ts#L89-L100) - `readUsage`, which runs the row's usage command"
  - "[code://packages/agent-acp/src/adapter.ts#L105-L116](../../../../packages/agent-acp/src/adapter.ts#L105-L116) - `measure`, the env a login's read runs with"
  - "[code://packages/agent-acp/src/plugin.ts#L110](../../../../packages/agent-acp/src/plugin.ts#L110) - a record setting of the `acp` engine"
---

## Objective

A session that a person opens, and a turn that ends, read the plan of the account.
A read runs at most once a minute for each account.
With `usageReadMinutes` above 0, it is read every N minutes while a session of the account is watched.

## Files

- `UPDATE: packages/agent-acp/src/facts.ts:89-100` - add `readPlan(key)`: the row's usage command with the login's env or the program's, at most once a minute for each key.
- `UPDATE: packages/agent-acp/src/session.ts` - `watched(true)` calls `readPlan`, and starts the key's timer.
- `UPDATE: packages/agent-acp/src/session/turn.ts` - a turn that ends calls `readPlan`.
- `UPDATE: packages/agent-acp/src/plugin.ts:110` - declare `usageReadMinutes` in the `acp` engine's schema: an integer from 0, default 0.
- `UPDATE: packages/agent-acp/README.md:64` - a row for `usageReadMinutes` in the record settings table.
- `UPDATE: packages/agent-acp/test/acp-account-plan.test.ts` - the cases of *Validation*.

## Steps

1. Add `readPlan(key)` to `facts.ts`, stamped before it runs so two reads in one minute run once.
2. Run the row's usage command with the env of the login or of the program, as `measure` builds it.
3. Call `readPlan` from the session's `watched(true)`.
4. Call `readPlan` when a turn ends.
5. Declare `usageReadMinutes` in the `acp` engine's schema, and read it from the record.
6. With the setting above 0, start one timer for a key at its first watched session.
7. Stop the key's timer when its last watched session leaves, or when the setting becomes 0.
8. Add a row for the setting to the record settings table in the README.
9. Write the cases of *Validation* with a fake clock and a fake usage command.

## Validation

- `packages/agent-acp/test/acp-account-plan.test.ts`: a first watch reads once; a second watch within a minute reads nothing.
- The same file: a turn that ends reads once a minute at most.
- The same file: `usageReadMinutes: 5` reads every 5 minutes while a client watches a session, and stops when none does.
- The same file: `usageReadMinutes: 0`, the default, starts no timer.
- `pnpm typecheck` and `node tools/test-run.mjs packages/agent-acp` pass.

## Resume

