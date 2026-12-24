---
title: A bot names its Backs' permission mode
status: done
depends: []
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/record.ts#L66-L119](../../../../packages/bot/src/record.ts#L66-L119) - `BotKept`, the fields kept on the record"
  - "[code://packages/bot/src/record.ts#L183-L199](../../../../packages/bot/src/record.ts#L183-L199) - `BotDraft`, what a write says"
  - "[code://packages/bot/src/record.ts#L332-L386](../../../../packages/bot/src/record.ts#L332-L386) - `checkRecord`, where a blank clears a field"
  - "[code://packages/bot/src/provider.ts#L281-L312](../../../../packages/bot/src/provider.ts#L281-L312) - `manifest`, the schema a client draws the form from"
  - "[code://packages/bot/src/provider.ts#L824-L845](../../../../packages/bot/src/provider.ts#L824-L845) - the record a write composes"
---

## Objective

A bot record keeps an optional `permissionMode`, a string the bot's harness names its mode with. A write sets it, a blank clears it, and the manifest names it.

## Files

- `UPDATE: packages/bot/src/record.ts:66-119` - `permissionMode` on `BotKept`.
- `UPDATE: packages/bot/src/record.ts:183-199` - `permissionMode` on `BotDraft`.
- `UPDATE: packages/bot/src/record.ts:332-386` - read it in `checkRecord`, with a blank as a clear.
- `UPDATE: packages/bot/src/provider.ts:281-312` - the field in `manifest`, with a description.
- `UPDATE: packages/bot/src/provider.ts:824-845` - keep it on the composed record.
- `UPDATE: packages/bot/test/bot-record.test.ts` - the cases of the field.

## Steps

1. Add `permissionMode?: string` to `BotKept` and `BotDraft`, each with a TSDoc comment.
2. Read it in `checkRecord` the way `checkRecord` reads `description`.
3. Treat a blank value as a clear, as `description` is.
4. Refuse a value that is not a string with -32602 and a sentence.
5. Add `permissionMode` to `manifest` as a string, with no `enum`.
6. Keep it on the record that `write` composes.

## Validation

- `packages/bot/test/bot-record.test.ts`: a make with a mode, an edit that changes it, a blank that clears it, a number refused.
- `packages/bot/test/bot-provider.test.ts`: a read of the bot answers the mode.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

Built on 2026-12-05: `permissionMode` is a field of `BotKept` and `BotDraft`, and `checkRecord` reads it with a blank as a clear.
The manifest names it with no `enum`, and the record a write composes keeps it.
The bot tools `bot_create` and `bot_update` do not take it, since the task names none of their fields.
