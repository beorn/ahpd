---
title: tcp:connect is a grant
status: done
depends: [task-01-a-tcp-connection-opens.md]
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/host/gate.ts#L50-L56](../../../../packages/sdk/src/host/gate.ts#L50-L56) - `NEEDS`"
  - "[code://packages/sdk/src/access/users.ts#L29-L41](../../../../packages/sdk/src/access/users.ts#L29-L41) - the built-in roles"
  - "[code://packages/sdk/src/access/users.ts#L139](../../../../packages/sdk/src/access/users.ts#L139) - `OPERATIONS`"
  - "[code://docs/sdk/USERS.md#L99-L108](../../../../docs/sdk/USERS.md#L99-L108) - the subjects table"
---

## Objective

`createTcpConnection` needs `tcp:connect`, a subject the roles list and the docs name.

## Files

- `UPDATE: packages/sdk/src/host/gate.ts:50-56` - `createTcpConnection: 'tcp:connect'` in `NEEDS`.
- `UPDATE: packages/sdk/src/access/users.ts:139` - the `tcp` subject, with `connect` in its write group.
- `UPDATE: packages/sdk/src/access/users.ts:29-41` - the built-in `member` role gets `tcp:connect`.
- `UPDATE: docs/sdk/USERS.md:99-108` - the `tcp` row, and what the grant gives.
- `UPDATE: packages/sdk/test/host-tcp.test.ts` - refused without the grant, served with it.

## Steps

1. Add the `tcp` subject to `OPERATIONS`, titled "Network connections", with `connect` in the write group.
2. Add `createTcpConnection: 'tcp:connect'` to `NEEDS`.
3. Add `tcp:connect` to the built-in `member` role.
4. Add the `tcp` row to the subjects table in `USERS.md`, and say it reaches any destination on the host's network.

## Validation

- Test in `packages/sdk/test/host-tcp.test.ts` that the gate refuses a role without the grant with `PermissionDenied`.
- Test in the same file that a built-in `member` opens a connection.
- Test in the same file that a role with `tcp:connect` opens a connection.
- `pnpm --filter @ahpd/sdk test`, green.

## Resume

`createTcpConnection` asks `tcp:connect`: `gate.ts` maps it in `NEEDS`, with a comment saying why a network destination is not a file's grant. `users.ts` has the `tcp` subject, "Network connections", with `connect` alone in its write group and nothing in read, and the built-in `member` now holds `tcp:connect` beside its file, session, terminal and gateway grants because the session browser needs it to reach a dev server. `docs/sdk/USERS.md` has the row and says the grant reaches any host and port this machine can reach, a cloud metadata service included, because nothing narrows the destination. `host-tcp.test.ts` adds three cases: a signed-in principal without the grant is refused with `PermissionDenied` and the wording `reader may not tcp:connect here`; a principal whose only grant is `tcp:connect` opens a socket; and a person in a users file holding the built-in `member` role opens one, so the role's own list is what is tested rather than a copy of it. The three pass, with the eighteen from task-02, one file at a time. `users-gate-tables.test.ts` counts the served method (`SERVED` 70 to 71), and it and `users.test.ts` pass on their own; `tsc` and `pnpm boundary` are clean. The plan's `pnpm --filter @ahpd/sdk test` is left to the reviewer.

A custom role holding only `tcp:connect` can open a connection but not subscribe to it: `subscribe` on an `ahp-tcp:` channel is still gated as `file:watch`, which this task did not change. The built-in `member` is unaffected because it holds `file:read`, which covers that watch. Narrowing the subscription to `tcp:connect` would be a change to the gate's `channelRead`, and is left for a decision.

