---
title: The message in flight does not count
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/rpc.ts#L163-L185](../../../../packages/sdk/src/rpc.ts#L163-L185) - the check"
---

## Objective

A client is closed only when the messages behind the one it reads are past the limit.

## Files

- `UPDATE: packages/sdk/src/rpc.ts:163-185` - the peer keeps the sizes it wrote, and `behind` leaves out the oldest message still in the socket.
- `UPDATE: packages/sdk/test/listen.test.ts` - a message larger than the limit, then a small one.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Keep a queue of the sizes the peer wrote.
2. Drop sizes from the front as the socket's buffered total falls.
3. Compare the buffered total less the oldest size with the limit in `behind`.
4. Write the test: a 2 MB message over a 1 MB limit, then a small message, keeps the client.
5. Keep the test of a client that reads nothing and gets closed.
6. Add the release note.

## Validation

- `listen.test.ts`: the client stays after one large message, and the host closes it when it stops reading.
- The sdk suite passes.

## Resume

The peer keeps the byte size of each frame it writes through `send` and `raw`.
It drops a size once the frames behind it account for all the socket holds.
`behind` compares the socket's total less the oldest frame's size with the limit.
The release note step was skipped, because the lead adds release notes at merge.
The test frame is 16 MB and not 2 MB.
On loopback the kernel takes a 2 MB frame whole, and the test then passes on the old code too.
The fake wire in `rpc.test.ts` for a lowered limit now holds `2 * LIMIT`, because the frame in flight no longer counts.
