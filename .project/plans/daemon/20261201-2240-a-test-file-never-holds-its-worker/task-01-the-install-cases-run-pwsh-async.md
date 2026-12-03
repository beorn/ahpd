---
title: The install cases run pwsh async
status: implemented
depends: []
layer: "scripts/install tests"
refs:
  - "[code://scripts/install/test/install-ps1.test.ts#L190-L270](../../../../scripts/install/test/install-ps1.test.ts#L190-L270) - the `spawnSync` runs"
---

## Objective

Each case of `install-ps1.test.ts` runs `pwsh` as an async child and awaits it, so the worker answers vitest while `pwsh` runs.

## Files

- `UPDATE: scripts/install/test/install-ps1.test.ts` - `run`, `runFile`, `userPath` and each other run in a case become async; the cases await them.

## Steps

1. Write one async helper that runs `pwsh` with arguments and an environment, and answers its status, stdout and stderr.
2. Make `run`, `runFile`, `userPath` and each other `spawnSync` in a case use the helper.
3. Make each case that calls them `async`, and await each call.
4. Keep `pwshFolder` synchronous, because it runs once at module load.

## Validation

- Run `scripts/install/test/install-ps1.test.ts` through the queue. It passes, or vitest skips it on a machine with no `pwsh`.
- Run `pnpm typecheck` under the lock. It passes.

## Resume

The file runs `pwsh` through one async helper, `pwsh`, and every case, both lifecycle hooks and `userPath` await it. `pwshFolder` stays synchronous, as the plan says.
The suite passes with all 24 cases skipped on this machine, which has no `pwsh`.
`pnpm typecheck` passes.
Nothing was found that the plan did not know.

