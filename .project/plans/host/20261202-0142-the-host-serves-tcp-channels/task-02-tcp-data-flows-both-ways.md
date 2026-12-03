---
title: TCP data flows both ways
status: todo
depends: [task-01-a-tcp-connection-opens.md]
layer: "sdk"
refs:
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/LOCAL_ENDPOINT.md#L111-L115 - data, eof, reset and the control lane
  - "[code://packages/server/src/wire.ts#L88-L110](../../../../packages/server/src/wire.ts#L88-L110) - the capture's `tcp/data` redaction"
---

## Objective

Bytes go between the socket and the client as `tcp/data`, within the channel's window.
The ends close with `tcp/eof` and `tcp/reset`, and the channel ends with its connection.

## Files

- `UPDATE: packages/sdk/src/host/tcp.ts` - data, eof and reset in both directions, through the channel's window.
- `UPDATE: packages/sdk/src/host/handshake.ts:713` - a replay lists each TCP channel it asked for in `missing`.
- `UPDATE: packages/sdk/test/host-tcp.test.ts` - an echo server, half close, reset, and a dropped connection.

## Steps

1. Send the socket's bytes as base64 `tcp/data` through the window, and pause the socket while the credit is spent.
2. Write a client's `tcp/data` to the socket, and give credit as the socket takes it.
3. Send `tcp/eof` when the socket ends, and end the socket on a client's `tcp/eof`.
4. Send `tcp/reset` on a socket error, and destroy the socket on a client's `tcp/reset`, outside the window.
5. Destroy every socket of a connection when it closes, and never resume one.
6. List a requested TCP channel in a replay's `missing`, and leave it out of a snapshot result.

## Validation

- Test in `packages/sdk/test/host-tcp.test.ts` an echo of 4 MiB each way within a 256 KiB window.
- Test in the same file a half close, a reset each way, and the sockets of a closed connection.
- `pnpm --filter @ahpd/sdk test` and `pnpm --filter @ahpd/server test`, green.

## Resume

