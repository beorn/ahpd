---
title: TCP connections are capped
status: done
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

`limits.ts` has `TCP_CONNECTIONS_PER_CLIENT` 256, `TCP_CONNECTIONS_PER_HOST` 512 and `TCP_CONNECTIONS_PER_PERSON` 256, and a reader for each. They are counts, so the least a pushed value may be is 1 rather than `MINIMUM_LIMIT_BYTES`, and `0` sets no limit, as the two byte limits do; a value that is neither is read as the default. `HostContext` holds `tcpOpen`, a running total and a map by person, and `host.ts` initializes it with the context. `tcp.ts` checks all three after the target and the channel are validated and before a socket is made, so a destination that never answers counts too: the per-connection count is the map's size, the host count is the running total, and the person count is read from `connection.principal?.id` at the create. The person is kept on the entry, so a sign-in after the fact does not move an open socket onto a count it was never admitted against. A place comes back when the socket closes: the entry keeps a `counted` flag, `uncount` is idempotent and runs both from `remove` and from the socket's own `close`, so a channel that stays for a window still owing bytes stops counting at the close and a channel that goes gives its place back with it. A create past a limit is `TcpConnectionOpenFailed` (`-32012`) naming the key in the message. A connection with no person is counted against the first two only.

The keys are in `ROOT_CONFIG_SCHEMA` in `root.ts`, and `HOST_OWN` in `root-config.test.ts` lists them in schema order. The plan named `docs/server/REFERENCE.md`, but that page is generated from the CLI (`commands`, `daemon`, `globals`) and holds no root config keys; the root config is documented in `docs/sdk/HOST.md`, so the three keys are a paragraph there, and the sentence in `docs/sdk/AHP.md` that counts this host's own keys moved from three to six and names them. The schema is also where a client reads them.

`host-tcp.test.ts` adds four cases: each of the three limits, pushed to 2, refuses the third connection and names its own key, and a closed channel frees its place. The freed-place case subscribes the two channels first, because a `tcp/reset` on a channel that has no window is ignored today and the channel would wait for its thirty-second lease. All twenty-five cases pass, one file at a time, and `root-config.test.ts` passes with the widened `HOST_OWN`; `tsc` and `pnpm boundary` are clean. The plan's `pnpm --filter @ahpd/sdk test` is left to the reviewer.

