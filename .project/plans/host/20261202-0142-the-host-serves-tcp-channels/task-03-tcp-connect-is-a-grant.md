---
title: tcp:connect is a grant
status: todo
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

