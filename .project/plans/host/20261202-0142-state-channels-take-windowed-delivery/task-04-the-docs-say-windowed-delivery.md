---
title: The docs say windowed delivery is served
status: done
depends: [task-02-a-large-message-goes-in-frames.md, task-03-the-host-takes-frames-and-gives-credit.md]
layer: "docs"
refs:
  - "[code://docs/sdk/AHP.md#L18-L19](../../../../docs/sdk/AHP.md#L18-L19) - says windowed delivery is not served"
  - "[code://UPSTREAM.md#L126](../../../../UPSTREAM.md#L126) - Pass 7: both experimental"
---

## Objective

`docs/sdk/AHP.md` says ahpd serves windowed delivery, with its limits.

## Files

- `UPDATE: docs/sdk/AHP.md:18-19` - windowed delivery is served on non-root state channels, with 1 MiB and 16 MiB.
- `UPDATE: UPSTREAM.md:126` - the line that says neither part is served.

## Steps

1. Replace the sentence in `AHP.md` that says windowed delivery is not served.
2. Name the channels that take it, the limits, and the ordinary path for a client that offers none.
3. Update the matching line in `UPSTREAM.md`.

## Validation

- Every link in the changed files resolves.

## Resume

`docs/sdk/AHP.md` now says windowed delivery is served on the non-root state channels, with a 1 MiB window and 16 MiB frames. `UPSTREAM.md` says the same beside the still-unserved TCP channel.

