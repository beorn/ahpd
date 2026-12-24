---
title: A manager template marks the bot
status: done
depends: []
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/template.ts#L24-L28](../../../../packages/bot/src/template.ts#L24-L28) - `BotTemplates`, which answers a template's text only"
  - "[code://packages/bot/src/record.ts#L66-L119](../../../../packages/bot/src/record.ts#L66-L119) - `BotKept`, where `folderOnly` goes"
  - "[code://packages/bot/src/record.ts#L332-L386](../../../../packages/bot/src/record.ts#L332-L386) - `checkRecord`, where a blank clears a field"
  - "[code://packages/bot/src/provider.ts#L790-L795](../../../../packages/bot/src/provider.ts#L790-L795) - the write reads the named template"
  - "[code://packages/bot/src/provider.ts#L281-L312](../../../../packages/bot/src/provider.ts#L281-L312) - `manifest`"
---

## Objective

A template whose frontmatter says `folderOnly: true` makes bots that keep `folderOnly: true` on their record. An edit may clear it, as any field clears.

## Files

- `UPDATE: packages/bot/src/template.ts:24-28` - `BotTemplates.frontmatter(name)`, the template's frontmatter.
- `UPDATE: packages/bot/src/record.ts:66-119` - `folderOnly?: true` on `BotKept`.
- `UPDATE: packages/bot/src/record.ts:332-386` - read `folderOnly` in `checkRecord`, with a blank as a clear.
- `UPDATE: packages/bot/src/provider.ts:790-795` - copy the template's `folderOnly` into a make.
- `UPDATE: packages/bot/src/provider.ts:281-312` - the field in `manifest`.
- `UPDATE: packages/bot/src/plugin.ts` - read a `templates` record's frontmatter for `BotTemplates`.
- `UPDATE: packages/bot/test/bot-provider.test.ts` - the cases of the key.

## Steps

1. Add `frontmatter(name)` to `BotTemplates`, read from the `templates` record with the host's YAML.
2. Add `folderOnly?: true` to `BotKept` and `BotDraft`, each with a TSDoc comment.
3. At a make that names a template, copy `folderOnly` from its frontmatter where the body says nothing.
4. Keep a body's own `folderOnly` over the template's.
5. Treat a blank or `false` as a clear in an edit.
6. Add the field to `manifest` as a boolean.

## Validation

- `packages/bot/test/bot-provider.test.ts`: a make from a `folderOnly` template keeps the field.
- Cases: a make from a plain template has none, and an edit clears it.
- A case: removing the template later leaves the field on the bot.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

Done on 2026-12-05.

- `BotTemplates.frontmatter(name)` is optional, so a test or a host that gives only `text` still builds. The plugin answers it from the `templates` record's own fields, which the record store already reads with its YAML.
- `checkRecord` reads `folderOnly`: `true` sets it, a blank, `false` or `null` clears it, and any other value is refused with -32602.
- A make copies the template's `folderOnly` only where the body names a template and says no `folderOnly` of its own.
- `bot-provider.test.ts` has one case for a make from a manager template, a plain one and none.
  It also checks a removed template, an edit that clears the field, and a body that wins.
