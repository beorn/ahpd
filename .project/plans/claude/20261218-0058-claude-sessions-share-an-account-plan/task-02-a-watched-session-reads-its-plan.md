---
title: A watched session reads its plan on open and on a timer
status: done
depends: [task-01-one-plan-for-each-account.md]
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/limits.ts#L264-L300](../../../../packages/agent-claude/src/session/limits.ts#L264-L300) - `refreshLimits`, the read through the session's CLI"
  - "[code://packages/agent-claude/src/usage.ts#L33-L77](../../../../packages/agent-claude/src/usage.ts#L33-L77) - `usageOf` and `snapshotsOf`, the one-shot read"
  - "[code://packages/agent-claude/src/options.ts#L320-L323](../../../../packages/agent-claude/src/options.ts#L320-L323) - the shape of a record setting"
---

## Objective

Opening a session reads the plan of its account once, at most once a minute for each account.
With `usageReadMinutes` above 0, the plan is read every N minutes while a session of the account is watched.

## Files

- `UPDATE: packages/agent-claude/src/session/limits.ts:264-300` - add `readPlan(ctx)`: the session's CLI when it is up, otherwise the one-shot read, at most once a minute for each key.
- `UPDATE: packages/agent-claude/src/usage.ts:33` - let `usageOf` run on the CLI's own sign-in, with a config folder and no token.
- `UPDATE: packages/agent-claude/src/session/query.ts` - `watched(true)` calls `readPlan`, and starts the key's timer.
- `UPDATE: packages/agent-claude/src/options.ts:320` - declare `usageReadMinutes`: an integer from 0, default 0.
- `UPDATE: packages/agent-claude/README.md:89` - a row for `usageReadMinutes` in the record settings table, which the docs site includes.
- `UPDATE: packages/agent-claude/test/agent-claude-account-plan.test.ts` - the cases of *Validation*.

## Steps

1. Add `readPlan(ctx)` to `limits.ts`, with the stamp of `refreshLimits` so two reads in one minute run once.
2. Call `refreshLimits` from `readPlan` when the session's CLI is up.
3. Call `usageOf` and `snapshotsOf` from `readPlan` when the CLI is down, with the login's token or the config folder.
4. Change `usageOf` so a missing token runs the CLI on its own sign-in, with `CLAUDE_CONFIG_DIR` set.
5. Call `readPlan` from the session's `watched(true)`.
6. Declare `usageReadMinutes` in `options.ts`, and read it from the record's values.
7. With the setting above 0, start one timer for a key at its first watched session.
8. Stop the key's timer when its last watched session leaves, or when the setting becomes 0.
9. Add a row for the setting to the record settings table in the README.
10. Write the cases of *Validation* with a fake clock.

## Validation

- `packages/agent-claude/test/agent-claude-account-plan.test.ts`: a first watch reads once; a second watch within a minute reads nothing.
- The same file: a session whose CLI is down reads through the one-shot read.
- The same file: `usageReadMinutes: 5` reads every 5 minutes while a client watches a session, and stops when none does.
- The same file: `usageReadMinutes: 0`, the default, starts no timer.
- `pnpm typecheck` and `node tools/test-run.mjs packages/agent-claude` pass.

## Resume

