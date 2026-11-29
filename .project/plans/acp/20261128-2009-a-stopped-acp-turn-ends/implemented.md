---
title: A stopped ACP turn ends - implemented
date: 2026-11-28
refs:
  - "[code://packages/agent-acp/src/session/turn.ts](../../../../packages/agent-acp/src/session/turn.ts)"
  - "[code://packages/agent-acp/src/session/quiet.ts](../../../../packages/agent-acp/src/session/quiet.ts)"
---

A stopped ACP turn ends as cancelled within `stopGraceMs`, whether or not its server answers the prompt.

## What was built

- [`code://packages/agent-acp/src/session/turn.ts`](../../../../packages/agent-acp/src/session/turn.ts) - `stoppable`: once a stop is asked, the prompt's wait fails with `StopGraceEnded` after the grace, and the turn ends as cancelled. The server is closed, as after any failed prompt.
- [`code://packages/agent-acp/src/session/quiet.ts`](../../../../packages/agent-acp/src/session/quiet.ts) - `STOP_GRACE_MS` and `StopGraceEnded`, and a look may fail with an error of its own.
- The `stopGraceMs` option in the record schema, the README and the live keys.

## Verified

- `agent-acp-quiet.test.ts`: a stopped turn whose server never answers ends as cancelled after the grace, with no error. The file passes 6 cases.
- The agent-acp suite passes 400 cases. A server that answers the stop still ends the turn at once, as the existing cancel cases show.

## Departures from the plan

- The case is in `agent-acp-quiet.test.ts`, beside the silence cases it shares a fixture mode with, not in `agent-acp-turn.test.ts`.
- The fixture needed no new mode: a prompt it never answers is also one whose stop it never answers.
- The grace is checked inside the prompt's look, which looks at least every second, not by a timer that `abort` arms.
- An answer after the grace is not written, because the failed prompt closes its server.
