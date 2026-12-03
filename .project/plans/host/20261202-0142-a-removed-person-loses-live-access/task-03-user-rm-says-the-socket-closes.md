---
title: user rm says the socket closes
status: done
depends: [task-01-a-removed-persons-socket-closes.md, task-02-a-queued-turn-checks-its-sender.md]
layer: "server, docs"
refs:
  - "[code://packages/server/src/commands/user.ts#L221](../../../../packages/server/src/commands/user.ts#L221) - the text"
  - "[code://docs/sdk/AUTHENTICATION.md#L24](../../../../docs/sdk/AUTHENTICATION.md#L24) - the revocation row"
---

## Objective

`ahpd user rm` and the docs say that removal revokes the person's credentials and closes their live connections.

## Files

- `UPDATE: packages/server/src/commands/user.ts:221` - the text.
- `UPDATE: docs/sdk/AUTHENTICATION.md:24` - the revocation row.
- `UPDATE: packages/server/test/server-commands.test.ts` - the text case, where it reads `user rm`.

## Steps

1. Print the text of the plan's *Answers* row for `ahpd user rm`.
2. Say in the revocation row that removal closes the person's sockets with 4403 and refuses their queued work.
3. Say that a role change applies to new subscriptions, and old ones last until the client reconnects.

## Validation

- The `user rm` case reads the new text.
- Every relative link in `AUTHENTICATION.md` resolves.

## Resume

Done 2026-12-02.
`node tools/test-run.mjs packages/server/test/server-commands.test.ts` passes.
Every relative link in `docs/sdk/AUTHENTICATION.md` resolves.
The type check and `pnpm boundary` pass.
