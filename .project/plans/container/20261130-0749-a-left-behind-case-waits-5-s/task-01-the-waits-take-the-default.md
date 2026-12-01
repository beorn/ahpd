---
title: The waits take the default
status: implemented
depends: []
layer: "test"
refs:
  - "[code://packages/computer/test/computer-disposable.test.ts](../../../../packages/computer/test/computer-disposable.test.ts) - the three waits"
---

## Objective

The three waits of 400 tries in `computer-disposable.test.ts` use the default of 1000 tries.

## Files

- `UPDATE: packages/computer/test/computer-disposable.test.ts` - the bound of the waits at lines 1116, 1141 and 1157.

## Steps

1. Remove the `400` argument from the three `until` calls.
2. Run `packages/computer/test/computer-disposable.test.ts` through the test queue.

## Validation

- The file passes through the test queue.
- Every CI job passes on the PR, `processes` included.

## Resume

- Built on 2026-11-30: the three waits take the default.
- `computer-disposable.test.ts` passes through the test queue, 69 cases.
