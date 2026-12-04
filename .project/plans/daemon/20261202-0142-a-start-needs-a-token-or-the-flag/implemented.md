---
title: A start needs a token or the flag - implemented
date: 2026-12-02
refs:
  - git://dfd93895ed82744970fee1d74f0d118fd7e57c89
  - "[code://packages/server/src/commands/options.ts](../../../../packages/server/src/commands/options.ts)"
---

A daemon that listens on a port no longer starts open on loopback.
It needs a token, a token file, a users file that names at least one person, or `--without-connection-token`.
A start with none of them stops and says what to pass.

## What was built

- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - `secret()` stops a listening start with none of the four credentials, with beorn's words. A users file counts only when it parses and names a person. A `--stdio` start is not held to the rule.
- [`code://packages/server/test/server-secret.test.ts`](../../../../packages/server/test/server-secret.test.ts) - the cases for the rule.
- The daemon starts in `packages/server/test` pass a token or `--without-connection-token`. The service cases put the flag in the configuration.
- [`code://DEVELOPER.md`](../../../../DEVELOPER.md) - how `pnpm dev`, `pnpm start` and `pnpm dev:bun` take a credential.
- [`code://docs/sdk/AUTHENTICATION.md`](../../../../docs/sdk/AUTHENTICATION.md) and [`code://docs/server/CONNECT.md`](../../../../docs/server/CONNECT.md) - the open loopback is gone, and the four credentials are stated.
- [`code://docs/updates/v0_17.md`](../../../../docs/updates/v0_17.md) - the release note under *Access*.

## Verified

- `server-secret.test.ts` covers loopback and `0.0.0.0` with no credential, a users file with a person, an empty or missing users file, the flag, and `--stdio`.
- The server, sdk and computer suites pass.
- One computer case, the leftover bring-back folder check of `computer-git-fetch`, failed at random and passed alone. Its problem file is [a-bring-back-leftover-check-reads-other-files-folders.md](../../../problems/a-bring-back-leftover-check-reads-other-files-folders.md).

## Departures from the plan

- None.

## Left for later

- None.
