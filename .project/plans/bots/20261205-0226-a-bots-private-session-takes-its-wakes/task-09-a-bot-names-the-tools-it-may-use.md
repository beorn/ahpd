---
title: A bot names the tools it may use
status: done
depends: []
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/record.ts#L67-L125](../../../../packages/bot/src/record.ts#L67-L125) - `BotKept`, where `tools` goes"
  - "[code://packages/bot/src/wake.ts#L569](../../../../packages/bot/src/wake.ts#L569) - the Back's `tools`, a fixed list today"
  - "[code://packages/bot/src/provider.ts#L281-L312](../../../../packages/bot/src/provider.ts#L281-L312) - `manifest`"
---

## Objective

A bot record keeps `tools`, the opt-in tools its Backs may use: `bot_create`, `bot_update`, `group_create` and `post_message`. A bot that names none gets none of `bot_create`, `bot_update` and `group_create`.

## Files

- `UPDATE: packages/bot/src/record.ts:67-125` - `tools` on `BotKept` and `BotDraft`, a list of those four names.
- `UPDATE: packages/bot/src/provider.ts:281-312` - the field in `manifest`, with the four names as its `enum`.
- `UPDATE: packages/bot/src/wake.ts:569` - name the Back's tools from the record.
- `UPDATE: packages/bot/test/bot-wake.test.ts` - the cases of the list.

## Steps

1. Add `tools` to the record, and refuse a name outside the four with -32602.
2. Name a new Back's tools from the record, with `send_message` as today.
3. Keep `post_message` on for every Back, as today: Softov, 2026-12-05, "post_message not off."
4. Read whether a plugin can change a running chat's opt-in tools, and use it where it can.
5. Write in *Resume* what a running Back gets where it cannot.

## Validation

- `packages/bot/test/bot-wake.test.ts`: a bot with no `tools` gets no `bot_create`, `bot_update` or `group_create`.
- Cases: a bot that names `bot_create` gets it, and the write refuses a name outside the four.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

- `BOT_TOOLS` names the four, and `tools` is on `BotKept`, `BotDraft`, the provider's write and the manifest, with the four as its `enum`. A name outside them is refused with -32602, and an empty list clears the field.
- A new Back is offered `post_message` and `send_message` as before, and the tools the bot names. `post_message` stays on for every Back, whatever the list says, as Softov answered on 2026-12-05.
- A plugin cannot change a running chat's opt-in tools: the host keeps them from the chat's start, and `PluginHost` has no call that changes them.
- So a running Back keeps the list it started with. A tool the bot names since reaches its next Back.
- `bot_create` and `bot_update` read the record at each call, so a tool the bot no longer names is refused at once.
- `bot_update` takes no `tools`, so a bot cannot widen its own list. A person's write sets it.
- A hand edit keeps the names of the four and drops the rest.

