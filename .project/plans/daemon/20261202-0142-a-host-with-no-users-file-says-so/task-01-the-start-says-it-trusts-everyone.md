---
title: The start says it trusts everyone
status: todo
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/commands/run.ts#L2356-L2404](../../../../packages/server/src/commands/run.ts#L2356-L2404) - the announcement"
---

## Objective

The announcement of a host with no users file has a line saying that every connection is trusted with every grant.

## Files

- `UPDATE: packages/server/src/commands/run.ts:2356-2404` - the line, where the `sign-in` line is left out.
- `UPDATE: packages/server/test/server-cli-start.test.ts` - the two cases.

## Steps

1. Read the line's words in beorn's `git://0e696139c`.
2. Add it to the announcement when the host has no `users`.
3. Start it with a word no `daemon.ts` pattern matches.

## Validation

- A start with no users file prints the line, and `ahpd status` shows it.
- A start with a users file prints the `sign-in` line and not this one.
- `node tools/test-run.mjs packages/server/test/server-cli-start.test.ts` passes.

## Resume
