---
title: The host serves TCP channels - implemented
date: 2026-12-02
refs:
  - git://f6cd0f52ca6d9e8066debe7f5f786e8033bc4be6
  - "[code://packages/sdk/src/host/tcp.ts](../../../../packages/sdk/src/host/tcp.ts)"
  - "[code://packages/sdk/src/host/limits.ts](../../../../packages/sdk/src/host/limits.ts)"
  - "[code://packages/sdk/test/host-tcp.test.ts](../../../../packages/sdk/test/host-tcp.test.ts)"
---

The host serves `createTcpConnection` and the `tcp/*` notifications, and says `tcpConnections` in `initialize`.
A VS Code window's session browser reaches a dev server through the host.
In a relayed dev container the window talks to the nested ahpd, so the port resolves in the container.

## What was built

- [`code://packages/sdk/src/host/tcp.ts`](../../../../packages/sdk/src/host/tcp.ts) - `createTcpConnection` checks the target, answers `AlreadyExists` for a channel in use, and answers `TcpConnectionOpenFailed` for a destination that cannot open.
- The socket is opened paused, with a thirty-second lease. A subscribe needs `flowControl` and answers an empty `channel/snapshot`.
- `tcp/data` goes both ways as base64 through the channel's window. `tcp/eof` ends the writable side, and `tcp/reset` destroys the socket.
- A channel whose socket has closed stays until its window has drained.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) wires the handler table, the per-connection `tcp` field and the notifications.
- [`code://packages/sdk/src/host/gate.ts`](../../../../packages/sdk/src/host/gate.ts) and [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts) - `tcp:connect` is a grant, and the built-in `member` holds it.
- [`code://packages/sdk/src/host/limits.ts`](../../../../packages/sdk/src/host/limits.ts) - root config limits of 256 connections per client, 512 per host and 256 per person, where `0` sets no limit.
- A create past a limit is `TcpConnectionOpenFailed` and names the key.
- `docs/sdk/AHP.md`, `HOST.md`, `USERS.md` and `UPSTREAM.md` say the channel is served. `.project/pending/tcp-channel-checks.md` holds the hand check.

## Verified

- `host-tcp.test.ts` has 25 cases.
- They cover a 4 MiB echo each way within a 256 KiB window, a half close, a reset each way, the grant, and each limit.
- `users-gate-tables.test.ts` counts the served method, and `root-config.test.ts` lists the three keys.
- `tsc` and `pnpm boundary` are clean.
- The whole-suite runs were left to the reviewer.
- The 1.148 session browser hand check was not run.

## Departures from the plan

- `host.ts` was changed, which the *Files* lists did not name.
- The three limits are documented in `docs/sdk/HOST.md`, since `docs/server/REFERENCE.md` is generated from the CLI and holds no root config keys.
- A subscription to an `ahp-tcp:` channel stays gated as `file:watch`. A role with only `tcp:connect` opens a connection and cannot subscribe.

## Left for later

- The hand check and the subscription grant - see [deferred.md](deferred.md).
