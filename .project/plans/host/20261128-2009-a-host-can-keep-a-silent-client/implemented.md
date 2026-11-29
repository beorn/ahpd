---
title: A host can keep a silent client - implemented
date: 2026-11-28
refs:
  - git://4b59c5d4f - the base the build is on
  - "[code://packages/sdk/src/liveness.ts](../../../../packages/sdk/src/liveness.ts)"
  - "[code://packages/sdk/src/listen.ts](../../../../packages/sdk/src/listen.ts)"
  - "[code://packages/sdk/src/host.ts](../../../../packages/sdk/src/host.ts)"
  - "[code://packages/server/src/commands/options.ts](../../../../packages/server/src/commands/options.ts)"
---

The root config key `silentClients` says what the host does with a client that stays silent after a ping.
`close` is the default and closes the client, as VS Code's host does.
`keep` keeps the client, pings it again, and logs once per connection that the client was kept.
A push of the key applies at the next timeout, with no restart.

## What was built

- [`code://packages/sdk/src/liveness.ts`](../../../../packages/sdk/src/liveness.ts) - `watchClient` takes a `Silent` reader, asks it at each timeout, and with `keep` logs once and starts the wait again.
- [`code://packages/sdk/src/types/listen.ts`](../../../../packages/sdk/src/types/listen.ts) - the `Silent` type and the optional `Connected.silent`.
- [`code://packages/sdk/src/listen.ts`](../../../../packages/sdk/src/listen.ts) - the Bun, Deno and Node listeners pass the connection's `silent` to `watchClient`; a raw node connection has none and is closed.
- [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts) - `ctx.silentClients` from `HostOptions.silentClients`, and `accept` returns the reader with a log line named for the client.
- [`code://packages/sdk/src/host/actions.ts`](../../../../packages/sdk/src/host/actions.ts) - a `root/configChanged` push sets `ctx.silentClients`.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - the `silentClients` field, flag `--silent-clients`, default `close`.
- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - the key is a daemon key that applies live.
- [`code://docs/sdk/HOST.md`](../../../../docs/sdk/HOST.md) and [`code://docs/server/CONFIGURE.md`](../../../../docs/server/CONFIGURE.md) - the key.

## Verified

- `packages/sdk/test/liveness.test.ts` passes 7 of 7. Its three new cases are: `close` closes, `keep` keeps and logs once over three timeouts, and a change to `close` closes a kept client.
- `server-root-config.test.ts` and `config-check.test.ts` pass 133 of 133, with the key in the daemon keys, its schema, its live write and its default.
- The sdk suite passes 5439 tests in 296 files, 6 skipped.
- The server suite passes 2009 tests in 102 files, 2 skipped.
- `pnpm -s typecheck` passes.

## Departures from the plan

- Task 01 Files - the monitor is built in `listen.ts`, not `host.ts`. The host gives its reader to the listener on the connection from `accept`.
- Task 01 Files - the close is changed in `watchClient`, which owns the close, not in `LivenessMonitor.onCloseTimer`.
- Task 01 Files - the key also goes through `config.ts`, `run.ts`, `rootconfig.ts`, `types/host.ts`, `context.ts`, `actions.ts` and `docs/server/CONFIGURE.md`, as every other live daemon key does.
- Task 01 Steps - with `keep`, the wait starts again after a timeout. The host goes on pinging, and a change to `close` closes the client at the next timeout.
- Task 01 Files - `docs/updates/v0_16.md` was not changed, by the coordinator's instruction.

## Left for later

- The rc.2 release note for the key.
