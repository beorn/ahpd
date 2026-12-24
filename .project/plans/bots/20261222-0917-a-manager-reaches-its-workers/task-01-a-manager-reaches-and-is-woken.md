---
title: A manager reaches and is woken
status: done
depends: []
layer: "plugin"
refs:
  - "[code://packages/bot/test/bot-managers.test.ts](../../../../packages/bot/test/bot-managers.test.ts) - the cases"
---

## Objective

A manager reaches every bot below it, its workers move up when it is removed, and a turn it sent into a worker wakes it.

## Files

- `CREATE: packages/bot/src/managers.ts` - `managers` and `subtreeOf`.
- `UPDATE: packages/bot/src/record.ts`, `provider.ts` and `store.ts` - `manager` and `wakesManager`, the write checks and the move up.
- `UPDATE: packages/bot/src/private.ts` - `botOf`, the bot of a private session.
- `UPDATE: packages/bot/src/plugin.ts` - `managers` in place of the single `seat`, and the `turn_end` ear.
- `UPDATE: packages/bot/src/template.ts` - `wake-worker.md`.
- `CREATE: packages/bot/test/bot-managers.test.ts`, and `UPDATE: packages/bot/test/bot-tools.test.ts`.
- `UPDATE: docs/plugins/BOTS.md`.

## Steps

1. Add `manager` and `wakesManager` to the record, the schema and the store.
2. Refuse a manager that is the bot itself, no bot, another owner's, or below the bot.
3. Move a removed manager's workers up to its own manager.
4. Set each bot's reach with its subtree at load and at each change.
5. Wake the manager when a turn it sent into a worker's private session ends.
6. Add the cases, and break the wake, the sender check and the subtree to see cases fail.

## Validation

- Each of the three breaks fails a case.
- `pnpm typecheck` passes, and `packages/bot` passes but for the cases that fail on main.

## Resume

- Built on 2026-12-22.
