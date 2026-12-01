---
title: Behind subtracts the unsent part
status: implemented
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/rpc.ts#L198-L205](../../../../packages/sdk/src/rpc.ts#L198-L205) - `behind`"
---

## Objective

`behind()` counts what the socket holds less the part of the oldest frame that is not sent yet.

## Files

- `UPDATE: packages/sdk/src/rpc.ts:202` - compute the unsent part of `sizes[0]`.
- `UPDATE: packages/sdk/src/rpc.ts:186-197` - the comment on `behind`.
- `UPDATE: packages/sdk/test/` - the slow-client suite; find it with `rg -ln "buffered" packages/sdk/test`.

## Steps

1. Set `holding` to `Math.max(0, (sizes[0] ?? 0) - Math.max(0, sized - held))`.
2. Set `queued` to `Math.max(0, held - holding)`.
3. Add a case where `buffered()` holds 1 byte of a large frame.
4. In that case, send frames past the limit.

## Validation

- The new case closes the client on the first frame past the limit.
- The existing large-snapshot cases pass.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

- Built on 2026-11-30: `behind` subtracts the unsent part of the oldest frame.
- `rpc.test.ts` passes through the test queue, 31 cases, including the new case of a client stalled one byte into a large frame.
- `listen.test.ts` passes through the test queue, 23 cases, the large-snapshot cases included.
