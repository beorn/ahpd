---
title: A host with no users file says so - implemented
date: 2026-12-03
refs:
  - git://80f60df4d
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts)"
  - "[code://packages/server/src/commands/status.ts](../../../../packages/server/src/commands/status.ts)"
  - "[code://packages/server/src/daemon.ts](../../../../packages/server/src/daemon.ts)"
---

A host that starts with no users file now says so in its announcement.
The line reads "no access policy declared: every local connection has admin reach".
`ahpd status` repeats it, and gives it in `--json`.
A host with a users file prints no such line, since its `sign-in` line says who may connect.

## What was built

- [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - writes the line when `users` is undefined, over a socket and over stdio alike.
- [`code://packages/server/src/daemon.ts`](../../../../packages/server/src/daemon.ts) - exports `NO_ACCESS_POLICY` and reads the line into the record as `noAccessPolicy`.
- [`code://packages/server/src/commands/status.ts`](../../../../packages/server/src/commands/status.ts) - prints the line and puts it in the `--json` output.
- `docs/server/USERS.md` and `docs/updates/v0_17.md` - one sentence under file access, and the release note under *Access*.

## Verified

- `server-cli-start.test.ts` starts a host with no users file and one with a users file, and checks the log and `status` for each.
- The `packages/server` suite passes with 2130 tests, and `tsc` and the boundary check are clean.

## Departures from the plan

- `ahpd status` reads only the lines `daemon.ts` puts in the record, so the line has a field of its own there, `noAccessPolicy`.
  The plan named only the announcement line.

## Left for later

- Nothing.
