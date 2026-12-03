---
title: TCP connections are capped
status: todo
depends: [task-01-a-tcp-connection-opens.md]
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/host/limits.ts#L25-L56](../../../../packages/sdk/src/host/limits.ts#L25-L56) - the root limits and `limitOf`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostTcpConnection.ts#L18 - 256 per connection
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L802 - 512 per host
---

## Objective

Open and opening TCP connections are capped at 256 per connection, 512 per host and 256 per person, each a root limit.

## Files

- `UPDATE: packages/sdk/src/host/limits.ts` - `tcpConnectionsPerClient`, `tcpConnectionsPerHost` and `tcpConnectionsPerPerson`, with their defaults.
- `UPDATE: packages/sdk/src/host/tcp.ts` - count each socket from its open to its close, against all three.
- `UPDATE: packages/sdk/test/host-tcp.test.ts` - each limit refuses the next connection, and a close frees a place.
- `UPDATE: docs/server/REFERENCE.md` - the three keys.

## Steps

1. Add the three keys beside `clientQueueBytes`, read as counts, with defaults 256, 512 and 256.
2. Count a socket from the moment `createTcpConnection` starts it until it closes.
3. Refuse a connection past any limit with `TcpConnectionOpenFailed`, naming the limit.
4. Count a connection with no person against the connection and host limits only.
5. Document the keys in `REFERENCE.md`.

## Validation

- Test in `packages/sdk/test/host-tcp.test.ts` that each limit, pushed to 2, refuses the third connection.
- Test in the same file that a closed connection frees its place.
- `pnpm --filter @ahpd/sdk test`, green.

## Resume

