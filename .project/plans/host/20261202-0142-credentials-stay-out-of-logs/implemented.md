---
title: Credentials stay out of logs - implemented
date: 2026-12-02
refs:
  - git://ce567daf152b0135482a1cf848f8f36c54fd5a4e
  - "[code://packages/server/src/wire.ts](../../../../packages/server/src/wire.ts)"
  - "[code://packages/sdk/src/host/handshake.ts](../../../../packages/sdk/src/host/handshake.ts)"
  - "[code://packages/sdk/src/types/host.ts](../../../../packages/sdk/src/types/host.ts)"
---

The traffic capture no longer writes an ID token or a password in clear.
`authenticate` accepts the optional `idToken` that a client sends with its token, and keeps it with the credential.

## What was built

- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - `authenticate` reads `idToken` from the raw params, refuses an empty one with `-32602`, and keeps a sent one on the credential.
- [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts) - `Credential.idToken`, documented as account information that nothing reads.
- [`code://packages/server/src/wire.ts`](../../../../packages/server/src/wire.ts) - the `--wire` replacer redacts `idToken` beside `token` on `authenticate`, and any string field named `password`.
- A value already written as a redaction marker stays as it is.
- [`code://docs/sdk/HOST.md`](../../../../docs/sdk/HOST.md) and [`code://docs/updates/v0_17.md`](../../../../docs/updates/v0_17.md) name both in the redaction list and the notes.

## Verified

- Two `idToken` cases in `authenticate-watching.test.ts`, and two in `wire-writer.test.ts`.
- The sdk, server and computer suites pass.

## Departures from the plan

- None.

## Left for later

- Nothing.
