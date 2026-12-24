---
title: A blind seat is shut out
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/test/session-seats.test.ts](../../../../packages/sdk/test/session-seats.test.ts) - the host's cases"
  - "[code://packages/bot/test/bot-seats.test.ts](../../../../packages/bot/test/bot-seats.test.ts) - the plugin's cases"
---

## Objective

A session that speaks for a participant opens only its own participant's sessions, and what its plugin set with `seatReaches`.

## Files

- `UPDATE: packages/sdk/src/host/context.ts` and `packages/sdk/src/host.ts` - `seatReach`.
- `UPDATE: packages/sdk/src/types/plugin.ts`, `packages/sdk/src/plugins/plugins.ts` and `packages/sdk/src/host/automations.ts` - `seatReaches`, of the plugin's own kind only.
- `UPDATE: packages/sdk/src/host/tooling.ts` - `seatShut`, asked by `mayOpen`, and `refused`, which writes the deny line.
- `UPDATE: packages/sdk/src/types/host.ts` and `packages/sdk/src/tools/session.ts` - `ToolCall.refused`, called where a named session is refused.
- `UPDATE: packages/bot/src/record.ts`, `provider.ts`, `store.ts` and `plugin.ts` - `reaches`, set at load, make, edit and remove.
- `CREATE: packages/sdk/test/session-seats.test.ts` and `packages/bot/test/bot-seats.test.ts`.
- `UPDATE: packages/bot/test/bot-tools.test.ts` - `bot_update` takes no `reaches`.
- `UPDATE: docs/plugins/BOTS.md` and `docs/plugins/PLUGINS.md`.

## Steps

1. Add `seatReach` to the host context, and `seatReaches` to the plugin host.
2. Add `seatShut` to the tooling, and ask it in `mayOpen` before the owner's reach.
3. Add `reaches` to the bot record, its schema and its store.
4. Set each bot's `reaches` at load before the private sessions wake, and at each change.
5. Add the cases, and break each rule of `seatShut` to see a case fail.
6. Run `packages/sdk` and `packages/bot` through vitest, and run `pnpm typecheck`.

## Validation

- Each rule of `seatShut` has a case that fails without it.
- `pnpm typecheck` passes, and the new cases pass.

## Resume

- Built on 2026-12-22, first as `readsBots`, then as `reaches` after Softov's answers.
- With no check, 6 host cases fail; with `reaches` ignored, 3 fail; without the same-owner rule, 1 fails.
