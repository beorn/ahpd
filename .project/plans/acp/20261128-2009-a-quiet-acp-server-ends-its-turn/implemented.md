---
title: A quiet ACP server ends its turn - implemented
date: 2026-11-28
refs:
  - "[code://packages/agent-acp/src/session/quiet.ts](../../../../packages/agent-acp/src/session/quiet.ts)"
  - "[code://packages/agent-acp/src/connection.ts](../../../../packages/agent-acp/src/connection.ts)"
---

An ACP turn fails by name when its server says nothing past a bound, and the chat takes the next message. A long replay, a running tool call and a wait on a person are not cut.

## What was built

- [`code://packages/agent-acp/src/session/quiet.ts`](../../../../packages/agent-acp/src/session/quiet.ts) - `watched` and `silence`: a wait raced against the server's silence, held while the caller says so.
- [`code://packages/agent-acp/src/connection.ts`](../../../../packages/agent-acp/src/connection.ts) - `heardAt`, when the server last wrote on stdout.
- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts) - `initialize`, `session/new`, `session/load`, `session/resume` and `session/fork` race `openingQuietMs`.
- [`code://packages/agent-acp/src/session/turn.ts`](../../../../packages/agent-acp/src/session/turn.ts) - a prompt races `openingQuietMs` until the server says anything, `promptQuietMs` after, and `toolQuietMs` while a tool call is open.
- The three options in the record schema and the README.

## Verified

- `agent-acp-quiet.test.ts`: 5 cases, a silent `initialize`, a silent `session/new`, a silent prompt, a prompt that answered once, and a bound of zero.
- The agent-acp suite passes.

## Departures from the plan

- An open tool call does not keep a clock of its own. While one is open, the server's silence runs against `toolQuietMs`, and the reason names the call. Any message from the server restarts it.
- Task 03 is dropped: the opening bound already ends a turn whose server never comes up.
- A silence failure closes the server, as any failed prompt does, so the next turn opens a new one.
