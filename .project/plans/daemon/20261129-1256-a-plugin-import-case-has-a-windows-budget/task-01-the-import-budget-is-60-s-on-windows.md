---
title: The import budget is 60 s on Windows
status: implemented
depends: []
layer: "tools"
refs:
  - "[code://tools/wait.ts#L21-L29](../../../../tools/wait.ts#L21-L29) - `IMPORT_CASE_MS`"
  - "[code://tools/wait.ts#L1-L10](../../../../tools/wait.ts#L1-L10) - `WAIT_MS`, the pattern of a value per platform in this file"
---

## Objective

`IMPORT_CASE_MS` is 60 s on Windows and 20 s elsewhere.

## Files

- `UPDATE: tools/wait.ts:21-29` - the value per platform, and a comment with the Windows times that set it.

## Steps

1. Set `IMPORT_CASE_MS` to 60 s on Windows and 20 s elsewhere, in the form of `WAIT_MS`.
2. Say in its comment that a first-party plugin's import took up to 15 s on a passing Windows runner.
3. Run `packages/server/test/plugin-load.test.ts` and `packages/server/test/plugin-ids.test.ts` through the test queue.
4. Run `packages/agent-pi/test/agent-pi-lazy.test.ts` through the test queue.

## Validation

- The three files pass through the test queue.
- `check-windows` passes on the PR.

## Resume

- Built on 2026-11-29: `IMPORT_CASE_MS` is 60 s on Windows and 20 s elsewhere, in the form of `WAIT_MS`.
- The three files pass on Linux through the test queue; `check-windows` runs on the PR.
