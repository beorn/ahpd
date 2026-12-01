---
title: A bot reads only its own sessions - implemented
date: 2026-11-30
refs:
  - "[code://packages/bot/src/wake.ts](../../../../packages/bot/src/wake.ts)"
  - "[code://packages/bot/src/plugin.ts](../../../../packages/bot/src/plugin.ts)"
  - "[code://packages/bot/test/bot-post.test.ts](../../../../packages/bot/test/bot-post.test.ts)"
---

The bot plugin asks whether a session is a bot's before it reads it, on a question and on a turn's end.
A session that is no bot's is left alone, so the host refuses nothing and the daemon lists no problem.

## What was built

- [`code://packages/bot/src/wake.ts`](../../../../packages/bot/src/wake.ts) - `ours(session)`, which waits for the rows at load and reads `started`. `reach` and `spoke` return at once without it.
- [`code://packages/bot/src/plugin.ts`](../../../../packages/bot/src/plugin.ts) - the sender-less branch of the `turn_end` ear asks `ours` before it reads the chat.
- [`code://packages/bot/test/bot-post.test.ts`](../../../../packages/bot/test/bot-post.test.ts) - the stubs record the sessions they read, and a case checks that another session's question, post and turn's end read nothing.

## Verified

- The new case fails without the fix.
- `packages/bot` passes through vitest, 16 files and 289 cases.
- `pnpm typecheck` passes.

## Departures from the plan

- none.

## Left for later

- none.
