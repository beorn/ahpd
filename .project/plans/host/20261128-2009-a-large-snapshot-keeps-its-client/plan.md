---
title: A large snapshot keeps its client
domain: host
status: planned
priority: high
created: 2026-11-28
revalidated: 2026-11-28
refs:
  - git://877b89012 - the last commit that holds the brief `a-large-snapshot-does-not-close-its-client.md`
  - "[code://packages/sdk/src/rpc.ts#L163-L185](../../../../packages/sdk/src/rpc.ts#L163-L185) - `behind` and `send`"
  - "[code://packages/sdk/src/host/limits.ts#L25-L56](../../../../packages/sdk/src/host/limits.ts#L25-L56) - `CLIENT_QUEUE_BYTES` and the `clientQueueBytes` root key"
---

## Goal

A client that reads a large session stays connected.
Today a snapshot larger than the client's queue limit closes the client on the next message, and the client loops: reconnect, snapshot, close.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `877b89012` and are in the brief at the `git://` ref.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A client is behind when what waits behind the message in flight is past the limit | Softov, 2026-11-28, asked for briefs 1 to 13 "fresh here" | 01 |
| The peer keeps the size of each message it writes | (defaulted: the socket reports only its total) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-message-in-flight-does-not-count](task-01-the-message-in-flight-does-not-count.md) | done | - |

## Risks and tradeoffs

- A client that stops reading right after a huge message holds it in memory. - The next message behind it is still bounded.

## Resume state

- **Done so far:** task 01 is built, see [implemented.md](implemented.md).
- **Next action:** review.
- **Open questions:** none.
- **Watch out for:** the in-process pair has no `buffered`; leave it unbounded as today.

## Final verification checklist

- [ ] A large snapshot does not close a reading client.
- [ ] A client that stops reading is still closed.
- [ ] The sdk suite passes, and `check-windows` passes.
