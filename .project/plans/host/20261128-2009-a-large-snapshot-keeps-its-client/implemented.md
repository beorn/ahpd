---
title: A large snapshot keeps its client - implemented
date: 2026-11-28
refs:
  - "[code://packages/sdk/src/rpc.ts](../../../../packages/sdk/src/rpc.ts)"
  - "[code://packages/sdk/test/listen.test.ts](../../../../packages/sdk/test/listen.test.ts)"
  - "[code://packages/sdk/test/rpc.test.ts](../../../../packages/sdk/test/rpc.test.ts)"
---

A client that reads a frame larger than its queue limit stays connected.
The host closes a client only when what waits behind the frame in flight is past the limit.

## What was built

- [`code://packages/sdk/src/rpc.ts`](../../../../packages/sdk/src/rpc.ts) - `createPeer` keeps the byte size of each frame it writes through `send` and `raw`.
  It drops a size once the frames behind it account for all the socket holds.
  `behind` compares the socket's total less the oldest size with the limit.
- [`code://packages/sdk/test/listen.test.ts`](../../../../packages/sdk/test/listen.test.ts) - a reading client gets one 16 MB frame over a 1 MB limit, then a small frame.
  It takes both and stays open.
- [`code://packages/sdk/test/rpc.test.ts`](../../../../packages/sdk/test/rpc.test.ts) - the fake wire for a lowered limit holds more than the limit plus the frame in flight.

## Verified

- `pnpm -s typecheck` clean.
- `listen.test.ts` 23 tests pass, with the existing tests that close a client that stops reading.
- The new test fails on the code before this change: the client is closed on the small frame.
- The sdk suite ran 296 files and 5443 tests: 5436 passed, 6 skipped, and 1 failed in `rpc.test.ts`.
  That fake held one constant total, which the frame in flight brought under the lowered limit.
  After the fixture change, `rpc.test.ts` 30 tests pass.

## Departures from the plan

- The test frame is 16 MB and not 2 MB. On loopback the kernel takes a 2 MB frame whole, so the socket holds nothing and the test passes on the old code too. The test now checks that the socket holds more than the limit before the small frame.
- `rpc.test.ts` changed, which the plan did not list.
  Its fake wire for a lowered limit now holds `2 * LIMIT` and not `LIMIT + 1`.
  The second send is then past the limit by more than the frame in flight.
- `raw` frames are weighed too. They go into the same socket, and a size left out would make the oldest frame wrong.
- The release note step was skipped, because the lead adds release notes at merge.

## Left for later

- none.
