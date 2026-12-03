---
title: The case waits for the pause
status: implemented
depends: []
layer: "agent-cofold tests"
refs:
  - "[code://packages/agent-cofold/test/agent-cofold-plugin.test.ts#L345-L358](../../../../packages/agent-cofold/test/agent-cofold-plugin.test.ts#L345-L358) - `pausedRun`"
---

## Objective

`pausedRun` waits up to 10 s for the run to pause, and throws with the run's last status when it does not.

## Files

- `UPDATE: packages/agent-cofold/test/agent-cofold-plugin.test.ts:345-358` - `pausedRun` waits by time and throws at the end.

## Steps

1. Replace the 400 zero timers in `pausedRun` with a poll every 10 ms until 10 s pass.
2. Keep the check for the session record before you list its runs.
3. Return when the newest run is `awaiting`.
4. Throw after 10 s with the newest run's status, or with "no record" when the session has none.

## Validation

- Run `packages/agent-cofold/test/agent-cofold-plugin.test.ts` through the queue. It passes.
- On the PR, `check-windows` passes.

## Resume

