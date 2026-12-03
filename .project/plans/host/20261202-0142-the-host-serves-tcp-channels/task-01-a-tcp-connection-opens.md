---
title: A TCP connection opens
status: todo
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L488-L505](../../../../packages/sdk/src/host/handshake.ts#L488-L505) - the `initialize` result"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostTcpConnections.ts#L46-L80 - VS Code's `createTcpConnection`
---

## Objective

`initialize` says `tcpConnections: {}`, and `createTcpConnection {channel, host, port}` opens a socket from the host to that destination.

## Files

- `CREATE: packages/sdk/src/host/tcp.ts` - the method, the sockets per connection, and the 30 second subscribe wait.
- `UPDATE: packages/sdk/src/host/handshake.ts:488-505` - say `tcpConnections: {}` on every direct connection.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:757-780` - a subscribe to an `ahp-tcp:` channel goes to `tcp.ts`.
- `CREATE: packages/sdk/test/host-tcp.test.ts` - the open, the errors and the subscribe rules.

## Steps

1. Check that the windowed delivery plan has status `built`; when it has not, stop and ask Softov.
2. Refuse with `InvalidParams` a channel that is not an `ahp-tcp:` URI.
3. Refuse with `InvalidParams` a blank host, or a port outside 1 to 65535.
4. Refuse a channel that is in use with `AlreadyExists`, and keep the existing connection.
5. Open the socket with `allowHalfOpen`, resolving the host on this host's network, with no destination check.
6. Answer `TcpConnectionOpenFailed` (`-32012`) when the socket fails to open.
7. Answer `{}` once the socket is open, and send no data before the subscribe.
8. Close a connection that nobody subscribes to within 30 seconds.
9. Refuse a subscribe from another connection, and a subscribe with no `flowControl`.
10. Answer the subscribe with an empty state.

## Validation

- Test in `packages/sdk/test/host-tcp.test.ts` an open to a local listener, each error, and a channel in use.
- Test in the same file the 30 second close with a fake clock, and another connection's subscribe.
- `pnpm --filter @ahpd/sdk test`, green.

## Resume

