---
title: A bot's group settings are on its record
status: done
depends:
  - task-09-a-plugin-posts-for-its-members.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/record.ts#L67-L125](../../../../packages/bot/src/record.ts#L67-L125) - `BotKept`, where the three fields go"
  - "[code://packages/bot/src/provider.ts#L281-L312](../../../../packages/bot/src/provider.ts#L281-L312) - `manifest`"
  - "[code://packages/bot/src/plugin.ts#L78-L88](../../../../packages/bot/src/plugin.ts#L78-L88) - the plugin options the fields fall back to"
---

## Objective

A bot record keeps `readsGroups`, yes by default, and `mentionDelay` and `wakeMessages`, which fall back to the plugin options. The bot plugin copies `readsGroups` onto the bot's participant entries as their `reads` flag, which the host checks.

## Files

- `UPDATE: packages/bot/src/record.ts:67-125` - the three fields on `BotKept` and `BotDraft`.
- `UPDATE: packages/bot/src/provider.ts:281-312` - the three fields in `manifest`, with their defaults said.
- `UPDATE: packages/bot/test/bot-record.test.ts` - the cases of the three fields.
- `CREATE: packages/bot/src/groups.ts` - `readsGroups` onto the bot's entries, with `groupSetParticipant`.
- `UPDATE: packages/bot/src/plugin.ts` - hear `participants_changed` and a bot's edit, and copy the flag.
- `CREATE: packages/bot/test/bot-groups.test.ts` - the cases of the copied flag.

## Steps

1. Add `readsGroups` as a boolean, and treat absent as yes.
2. Add `mentionDelay` in seconds and `wakeMessages` as counts, and refuse a value under 1 with -32602.
3. Treat a blank as a clear, so the plugin option applies again.
4. Copy `readsGroups` onto a bot's entry as `reads` when `participants_changed` names a new `bot:<slug>`.
5. Copy it onto every entry from `groupsWith` when an edit changes the bot's `readsGroups`.

## Validation

- `packages/bot/test/bot-record.test.ts`: a bot keeps each field, and a blank clears it.
- Cases: the write refuses a `mentionDelay` of 0, and a bot with no `readsGroups` reads groups.
- `packages/bot/test/bot-groups.test.ts`: a bot added with `readsGroups: false` gets `reads` off, and an edit turns it on in every group.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

- **Steps 1 to 3 built on 2026-12-05.** `BotKept` and `BotDraft` hold `readsGroups`, `mentionDelay` and `wakeMessages`, and `manifest` names each with its default.
- A write refuses a count under 1, a fraction of `wakeMessages` and a `readsGroups` that is no boolean, with -32602. A blank or a null clears each field.
- A hand edit that a write would refuse drops the field, so the plugin option applies.
- `bot-record.test.ts` and `bot-provider.test.ts` hold the cases.
- **Step 4 waited** on Softov, who chose "Host checks a reads flag" on 2026-12-06. Steps 4 and 5 copy the flag, and task 10 checks it.
- **Steps 4 and 5 built on 2026-12-06.** `groupReads` in `packages/bot/src/groups.ts` copies a bot's `readsGroups` onto its entries as `reads`.
- It copies on `participants_changed`, and on an edit that changes the setting.
- An entry that already says what the bot says is left alone, so each copy is heard once.
- The host now counts an open group as a group while it still records the session, since `participants_changed` fires from inside the group's `create`.
- `groupsWith` answers no group on a host that serves none, so an edit of a bot there says nothing.
