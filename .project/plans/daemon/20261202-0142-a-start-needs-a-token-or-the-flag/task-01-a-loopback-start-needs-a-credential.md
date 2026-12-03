---
title: A loopback start needs a credential
status: todo
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/commands/options.ts#L1684-L1728](../../../../packages/server/src/commands/options.ts#L1684-L1728) - `secret`"
  - "[code://packages/server/test/server-secret.test.ts](../../../../packages/server/test/server-secret.test.ts) - its cases"
---

## Objective

`secret` stops a start that listens with no token, no token file, no users file that names somebody and no `--without-connection-token`.

## Files

- `UPDATE: packages/server/src/commands/options.ts:1684-1728` - the loopback branch stops, and a users file with a person counts.
- `UPDATE: CHANGELOG.md` - the release note.
- `UPDATE: packages/server/test/server-secret.test.ts` - the cases in *Validation*.

## Steps

1. Return early for a `--stdio` start, with today's `from`.
2. Count the people in the users file when `--users` names one.
3. Accept a users file with at least one person on any bind, with a `from` that says so.
4. Stop every other start with no token key, with the words of the plan's *Answers*.
5. Write the release note.

## Validation

- `server-secret.test.ts`: loopback with no key stops with the words.
- A users file with one person runs on loopback and on `0.0.0.0`; one with none stops.
- `--without-connection-token` and `--stdio` run.
- `node tools/test-run.mjs packages/server/test/server-secret.test.ts` passes.

## Resume
