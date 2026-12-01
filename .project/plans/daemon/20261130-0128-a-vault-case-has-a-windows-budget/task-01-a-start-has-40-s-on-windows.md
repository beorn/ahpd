---
title: A start has 40 s on Windows
status: implemented
depends: []
layer: "test"
refs:
  - "[code://packages/server/test/vault-port.test.ts#L47-L96](../../../../packages/server/test/vault-port.test.ts#L47-L96) - `cli` and the two cases"
  - "[code://tools/wait.ts#L22-L31](../../../../tools/wait.ts#L22-L31) - the form of a value per platform"
---

## Objective

On Windows a daemon start in `vault-port.test.ts` gets 40 s, and each case gets 40 s for each start it makes.

## Files

- `UPDATE: packages/server/test/vault-port.test.ts:47-96` - the start's kill timer and each case's budget per platform, with the Windows times that set them.

## Steps

1. Bound a start at 40 s on Windows and 15 s elsewhere, and kill it in `cli` at that bound.
2. Give each case 40 s per start on Windows, and keep 20 s elsewhere.
3. Give in a comment the case times: up to 7.4 s when the runner passed, and 14.2 s when busy.
4. Run `packages/server/test/vault-port.test.ts` through the test queue.

## Validation

- The file passes through the test queue.
- `check-windows` passes on the PR.

## Resume

- Built on 2026-11-30: `START_MS` and `caseMs` in the test file.
- `vault-port.test.ts` passes on Linux through the test queue, 2 cases.
