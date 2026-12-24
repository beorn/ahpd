---
title: A blind bot sees no other bot - implemented
date: 2026-12-22
refs:
  - "[code://packages/sdk/src/host/tooling.ts](../../../../packages/sdk/src/host/tooling.ts)"
  - "[code://packages/bot/src/plugin.ts](../../../../packages/bot/src/plugin.ts)"
  - "[code://packages/sdk/test/session-seats.test.ts](../../../../packages/sdk/test/session-seats.test.ts)"
  - "[code://packages/bot/test/bot-seats.test.ts](../../../../packages/bot/test/bot-seats.test.ts)"
---

A bot's private session, and each session it starts, opens only its own sessions in the session tools.
Its `reaches` opens more, one way: `owner` for the owner's own sessions, and `bot:<slug>` for a bot of the same owner.

## What was built

- [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - `seatShut`, which `mayOpen` asks after the group check.
- `PluginHost.seatReaches(participant, reach)`, of the plugin's own kind, which sets `HostContext.seatReach`.
- [`code://packages/bot/src/plugin.ts`](../../../../packages/bot/src/plugin.ts) - `seat`, called at load for each bot that reaches something, at each change of `reaches`, and at remove.
- `reaches` in the bot record, its schema and its store. `bot_update` does not take it.
- `ToolCall.refused`, which `opened` in the session tools calls, so the host writes one `access deny` line for a refused session the call named.

## Verified

- Each rule of `seatShut` has a host case that fails without it.
- The 11 host cases, the 3 plugin cases and the `bot_update` case pass.
- `pnpm typecheck` passes.
- In `packages/sdk` and `packages/bot`, 11 cases in 8 files fail on main as well, and none of them is about sessions of bots.

## Departures from the plan

- The first build had `readsBots`, a pool where bots saw each other both ways. Softov had not asked for it, and `reaches` replaced it.

## Left for later

- A manager hierarchy, as its own plan. Softov's answers of 2026-12-22: a manager does everything a session tool does to its workers' sessions, and reaches its whole subtree. How the hierarchy is written is open: Softov asked to think it through for "2 or 3 managers and workers".
- A refusal names `session:others`, which does not say that the bot's reach is why.
