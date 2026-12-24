---
title: The wake templates ship as defaults
status: done
depends: []
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/template.ts#L37-L77](../../../../packages/bot/src/template.ts#L37-L77) - the default `AGENTS.md` text, its path and its read"
  - "[code://packages/bot/src/folder.ts#L52-L63](../../../../packages/bot/src/folder.ts#L52-L63) - `prepareAgentsTemplate`, which writes the default where it is absent"
  - "[code://packages/bot/src/context.ts#L28-L32](../../../../packages/bot/src/context.ts#L28-L32) - `contextBlock`, the shape each template's context keeps"
  - file:///home/softov/.config/ahpd/templates/bots/wake-automation.md - the example text and its words
---

## Objective

`wake-automation.md` and `wake-finished.md` ship in the code. The plugin writes each to `<configDir>/templates/bots/` at load where it is absent, and reads it at each wake.

## Files

- `UPDATE: packages/bot/src/template.ts:37-77` - the two default texts, their paths, and a read that falls back to the shipped text.
- `UPDATE: packages/bot/src/folder.ts:52-63` - write both files at load where they are absent.
- `UPDATE: packages/bot/test/bot-folder.test.ts` - the cases of the two files.

## Steps

1. Add `DEFAULT_WAKE_AUTOMATION` from the example file, with `{{automation}}`, `{{event}}`, `{{time}}` and `{{instructions}}`.
2. Drop the example's line on `post_message` with `chat`, which the group plan adds.
3. Add `DEFAULT_WAKE_FINISHED`, with `{{session}}`, `{{title}}`, `{{status}}` and `{{time}}` in a context block.
4. Add `wakeTemplate(configDir, name)`, which reads the file or answers the shipped text.
5. Write both files in `prepareAgentsTemplate` with the `wx` flag, as it writes `AGENTS.md`.
6. Fill a template with `fillWords`, as `agentsFilled` does.

## Validation

- `packages/bot/test/bot-folder.test.ts`: the load writes both files where absent, and keeps a file that is there.
- Cases: an edited file is what the next read answers; an unreadable file answers the shipped text.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

- `template.ts` ships `DEFAULT_WAKE_AUTOMATION` and `DEFAULT_WAKE_FINISHED`, each with a `title` in its frontmatter as the example file has.
- `wakeTemplate` reads the file or answers the shipped text, and `wakeFilled` fills its body without the frontmatter.
- `prepareAgentsTemplate` writes both files with the `wx` flag beside `AGENTS.md`.
- The automation text drops the example's line on `post_message` with `chat`, and keeps its last sentence.

