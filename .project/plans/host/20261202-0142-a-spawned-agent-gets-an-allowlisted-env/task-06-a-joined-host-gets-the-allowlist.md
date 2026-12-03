---
title: A joined host gets the allowlist
status: todo
depends: [task-02-a-pass-list-is-read-and-checked.md]
layer: "server"
refs:
  - "[code://packages/server/src/commands/join.ts#L229](../../../../packages/server/src/commands/join.ts#L229) - the joined host process gets `{ ...process.env, ...asked.env }`"
---

## Objective

A joined session's host process on this machine starts from the base with its asked `env` over it.
It gets `childEnvPass` too, so its own agents get the same base.

## Files

- `UPDATE: packages/server/src/commands/join.ts:229` - the spawn's `env` starts from the base, and the pass list is handed to the joined host.
- `UPDATE: packages/server/test/join.test.ts` - the environment case.

## Steps

1. Build the joined host's environment from the base with `asked.env` over it.
2. Hand the joined host the same `childEnvPass` entries, in the way it takes its other settings.
3. Log the held-back names once per command.

## Validation

- `packages/server/test/join.test.ts`: the joined host's environment has no test variable outside the base, and its `childEnvPass` matches this host's.
- The server suite passes.

## Resume

