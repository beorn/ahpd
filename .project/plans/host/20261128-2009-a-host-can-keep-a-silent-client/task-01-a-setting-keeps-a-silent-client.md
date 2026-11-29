---
title: A setting keeps a silent client
status: done
depends: []
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/liveness.ts#L140-L150](../../../../packages/sdk/src/liveness.ts#L140-L150) - the close"
---

## Objective

With `silentClients: "keep"`, a client that does not answer the ping stays connected, and the log says so once.

## Files

- `UPDATE: packages/sdk/src/liveness.ts:140-150` - `onTimeout` closes only when the setting is `close`.
- `UPDATE: packages/sdk/src/host.ts` - the root key is read where the monitor is built.
- `UPDATE: packages/server/src/commands/options.ts` - the `silentClients` key in the config schema.
- `UPDATE: packages/sdk/test/liveness.test.ts` - a silent client with each value.
- `UPDATE: docs/sdk/HOST.md` - the key.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Add `silentClients` to the root config schema with `close` and `keep`, `close` by default.
2. Read it in the code that builds the liveness monitor.
3. Log once and keep the connection on a timeout with `keep`.
4. Write the tests.
5. Document the key and add the release note.

## Validation

- `liveness.test.ts`: `close` closes a silent client; `keep` keeps it and logs once.
- The sdk and server suites pass.

## Resume

Built and validated.
The key passes from `config.json` through `HostOptions.silentClients` to the host, and a push applies at the next timeout.
The monitor is built in `listen.ts`, not `host.ts`, so the host hands its reader to the listener on the connection it returns from `accept`.
The release note was not written, by the coordinator's instruction.
