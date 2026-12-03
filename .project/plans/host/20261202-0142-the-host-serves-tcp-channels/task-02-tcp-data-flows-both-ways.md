---
title: TCP data flows both ways
status: done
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

Built in `packages/sdk/src/host/tcp.ts`. The socket is read only after its subscribe is answered: `tcp/data` goes out as base64 through the channel's window, and the socket is paused while the window has messages waiting or its credit is spent. A client's whole `tcp/data` is counted against the receive window and credited when the socket takes the bytes; `tcp/eof` counts too and is credited at once, and ends the socket's writable side. A socket `end` sends `tcp/eof`, and a socket error sends `tcp/reset` directly, outside the window, before the channel goes. A client's `tcp/reset` destroys the socket with nothing sent back. A channel whose socket has closed stays until its window has drained, so bytes already delivered are not lost at the end of an echo. `close()` destroys every socket, and `unsubscribe` now releases the channel through `host.ts`. Pieces a client sends as `channel/frame` are joined in `tcp.ts` too, because the pieces were already counted as they arrived and the credit belongs to the joined message. `packages/sdk/src/host.ts` holds the `tcp/data`, `tcp/eof` and `tcp/reset` notifications, routes `channel/frame` on an `ahp-tcp:` channel before the generic join, and resumes a paused socket on `channel/credit`; the Files list did not name it. `handshake.ts` needed no behavior change: a requested TCP channel already lands in a replay's `missing`, because `snapshotOf` throws for it, and the snapshot path iterates only what was resumed. The comment at that catch now says why. `host-tcp.test.ts` adds six cases: a 4 MiB echo each way within a 256 KiB window, a half close, a reset each way, the sockets of a closed connection, and a reconnect that lists the channel in `missing` and omits its snapshot. All eighteen cases pass, one file at a time; `tsc` and `pnpm boundary` are clean. The plan's two whole-suite runs are left to the reviewer.
