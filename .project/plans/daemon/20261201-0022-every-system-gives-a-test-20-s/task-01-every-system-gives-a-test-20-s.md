---
title: Every system gives a test 20 s
status: implemented
depends: []
layer: "tools"
refs:
  - "[code://vitest.config.ts#L28-L37](../../../../vitest.config.ts#L28-L37) - the limit per case"
  - "[code://tools/wait.ts#L1-L10](../../../../tools/wait.ts#L1-L10) - the limit of a wait"
---

## Objective

`testTimeout` is 20000 and `WAIT_MS` is 15000 on every system.

## Files

- `UPDATE: vitest.config.ts:28-37` - `testTimeout: 20_000`, and its comment names the decision.
- `UPDATE: tools/wait.ts:1-10` - `WAIT_MS = 15_000`, and its comment.
- `UPDATE: tools/git.ts:15-24` - the comment, if it names a platform.

## Steps

1. Set `testTimeout` to `20_000` and remove its platform branch.
2. Set `WAIT_MS` to `15_000` and remove its platform branch.
3. Rewrite the two comments to say one limit holds on every system, and why.
4. Search `rg -n "five seconds|5 s|4 s|4_000|5_000" tools vitest.config.ts` for other text that names the old Linux limits, and correct it.
5. Run `tools/test-run.test.ts` and `packages/sdk/test/host-tools.test.ts` through the queue.

## Validation

- Both suites pass.
- `rg -n "win32" vitest.config.ts tools/wait.ts` finds only `IMPORT_CASE_MS`.
- Every CI job passes on the PR.

## Resume

- **Done:** both limits and their comments are set; `tools/test-run.test.ts` and `packages/sdk/test/host-tools.test.ts` pass, and so does `pnpm typecheck`.
- **Left:** the PR's CI jobs.
