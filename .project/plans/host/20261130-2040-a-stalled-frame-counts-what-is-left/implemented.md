---
title: A stalled frame counts what is left - implemented
date: 2026-11-30
refs:
  - "[code://packages/sdk/src/rpc.ts#L185-L206](../../../../packages/sdk/src/rpc.ts#L185-L206) - `behind`"
  - "[code://packages/sdk/test/rpc.test.ts#L183-L206](../../../../packages/sdk/test/rpc.test.ts#L183-L206) - the stalled large frame"
  - "[code://packages/sdk/test/listen.test.ts#L486-L530](../../../../packages/sdk/test/listen.test.ts#L486-L530) - the large snapshot cases"
---

A client that stops one byte before the end of a large frame is closed once the frames behind it pass the limit. `behind` now subtracts only the part of the oldest frame that the socket still holds, not the whole frame.

## What was built

- [`code://packages/sdk/src/rpc.ts`](../../../../packages/sdk/src/rpc.ts) - `behind` sets `holding` to the unsent part of `sizes[0]`, `Math.max(0, (sizes[0] ?? 0) - Math.max(0, sized - held))`, and `queued` to what the socket holds less that. The comment on `behind` says what is subtracted.
- [`code://packages/sdk/test/rpc.test.ts`](../../../../packages/sdk/test/rpc.test.ts) - a new case in `a client that is not reading` writes a frame of four limits and leaves the client holding one byte of it. A frame of one limit then goes out behind it, and the next one is dropped with the client closed.

## Verified

- `rpc.test.ts` through the test queue: 31 tests pass, the new case included.
- `listen.test.ts` through the test queue: 23 tests pass, the existing large-snapshot cases included.
- `pnpm typecheck` under the typecheck lock: clean.

## Departures from the plan

- none.

## Left for later

- none.
