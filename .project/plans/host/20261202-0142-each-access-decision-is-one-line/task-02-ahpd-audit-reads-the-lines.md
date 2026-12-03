---
title: ahpd audit reads the lines
status: done
depends: [task-01-an-access-line-names-its-actor.md]
layer: "server"
refs:
  - "[code://packages/server/src/config.ts#L885](../../../../packages/server/src/config.ts#L885) - `daemonLog`"
  - "[code://packages/server/src/commands/registry.ts#L30-L75](../../../../packages/server/src/commands/registry.ts#L30-L75) - the verbs"
---

## Objective

`ahpd audit` prints the access lines of the daemon log, with filters for the actor, the decision and a time.

## Files

- `CREATE: packages/server/src/commands/audit.ts` - the verb.
- `UPDATE: packages/server/src/commands/registry.ts:30-75` - `declareAudit`.
- `CREATE: packages/server/test/audit.test.ts` - the cases in *Validation*.

## Steps

1. Read `daemon.log` and the file a start moved aside.
2. Keep only the access lines, in time order.
3. Filter by the flags of beorn's `ahpd audit`, and add `--json`.
4. Print one row per line.

## Validation

- `audit.test.ts` reads a log with three access lines and two other lines, and prints three rows.
- A filter on the actor prints that actor's rows only.
- `node tools/test-run.mjs packages/server/test/audit.test.ts` passes.

## Resume

Built. `--resource` takes an absolute path, which covers itself and what is under it by segment, or a value compared as written: the resource selector helpers of beorn's fork are not on main.
`--decision allow|deny` is added, as the objective names it.
It reads `daemon.log.1` first, then `daemon.log`.
