---
title: Each access decision is one line - implemented
date: 2026-12-03
refs:
  - git://251502f61a2b75e1b1a55f62f4292646a3117324
  - "[code://packages/sdk/src/host/accesslines.ts](../../../../packages/sdk/src/host/accesslines.ts)"
  - "[code://packages/server/src/commands/audit.ts](../../../../packages/server/src/commands/audit.ts)"
---

Each access refusal and each allowed write is one log line that names its actor.
`ahpd audit` reads the lines back without a running daemon.

## What was built

- [`code://packages/sdk/src/host/accesslines.ts`](../../../../packages/sdk/src/host/accesslines.ts) - `access <allow|deny> actor=... principal=... member=... <fields>`, in beorn's format.
- A refusal is written at `warn`, an allowed write at `info`, and a turn's start is one `turn` line with its actor.
- A value with a space or a quote is a JSON string. A line holds ids, paths and rule names, never a token, a header or file contents.
- The lines are written at these points:
- the admission gate, folder reach and host tool paths.
- resource methods, terminals, chat actions and session methods.
- automations, lifecycle and chat workspace.
- host-policy denials in `spawn.ts`, served `x-` commands and `/mcp`.
- HTTP command scopes, and owner refusals of another person's record.
- [`code://packages/server/src/commands/audit.ts`](../../../../packages/server/src/commands/audit.ts) - `ahpd audit` reads `daemon.log.1` then `daemon.log`, with `--actor`, `--decision`, `--resource`, `--since`, `--limit` and `--json`.
- [`code://docs/server/USERS.md`](../../../../docs/server/USERS.md) documents the command.

## Verified

- `access-lines.test.ts` (8) and `audit.test.ts` (7), and cases in `people-bound`, `session-place`, `host-permissions` and `connector-fields`.
- `packages/sdk` 5953 pass, `packages/server` 2129, `packages/tasks` 70.
- `tsc` and boundary are clean.

## Departures from the plan

- The `hab-*` fields read `absent`, because main has no hab identity. Softov chose not to take `951a7280b`.
- `--resource` takes an absolute path or a value compared as written, since beorn's selector helpers are not on main.
- `--decision allow|deny` was added, as the objective names it.

## Left for later

- Name and client-id clashes, a chat's state, and the daemon declining its own restart or update write no line, on purpose. Task 01 *Resume* gives the reasons.
