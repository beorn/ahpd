---
title: A Back starts in the bot's mode
status: done
depends:
  - task-01-a-bot-names-its-backs-mode.md
  - task-04-a-back-takes-a-config-change.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/wake.ts#L488-L532](../../../../packages/bot/src/wake.ts#L488-L532) - `backOf`, where the Back starts"
  - "[code://packages/bot/src/wake.ts#L465-L478](../../../../packages/bot/src/wake.ts#L465-L478) - `currentBack`, which starts a new Back on an agent change"
  - "[code://packages/bot/src/plugin.ts#L72-L81](../../../../packages/bot/src/plugin.ts#L72-L81) - the option defaults"
  - "[code://packages/bot/src/plugin.ts#L482-L487](../../../../packages/bot/src/plugin.ts#L482-L487) - how an option is read and checked"
  - "[code://packages/sdk/src/types/plugin.ts#L187-L233](../../../../packages/sdk/src/types/plugin.ts#L187-L233) - `ChatRequest.config`"
  - "[code://packages/bot/src/names.ts#L245](../../../../packages/bot/src/names.ts#L245) - `CurrentBacks`, the row of each Front's Back, which gains the mode the plugin last set"
---

## Objective

`backOf` starts a Back in the bot's mode, else the plugin option's, else `auto` for a Back no person watches. A mode the harness does not offer is not passed. A mode edit reaches a running Back as a config change at its next message.

## Files

- `UPDATE: packages/bot/src/wake.ts:488-532` - resolve the mode and pass it in `config`.
- `UPDATE: packages/bot/src/wake.ts:465-478` - set a running Back's mode where the record's mode changed since the plugin last set it.
- `UPDATE: packages/bot/src/names.ts:245` - the mode the plugin last set, in each Front's row.
- `UPDATE: packages/bot/src/plugin.ts:72-81` - the option `permissionMode`, with no default value.
- `UPDATE: packages/bot/src/plugin.ts:482-487` - read the option, and log a problem for a value that is not a string.
- `UPDATE: packages/bot/package.json` - the option `permissionMode` in the options schema.
- `UPDATE: packages/bot/i18n/es.json` - the option's description in Spanish.
- `UPDATE: packages/bot/i18n/pt.json` - the option's description in Portuguese.
- `UPDATE: packages/agent-claude/src/claude.ts:360` - `permissionMode` is `chatMutable`, as VS Code's Claude agent marks it.
- `CREATE: packages/agent-claude/test/agent-claude-chat-mode.test.ts` - a chat holds its own mode, and the session's picker sets it for the default chat.
- `UPDATE: packages/bot/test/bot-wake.test.ts` - the cases of the mode.
- `UPDATE: packages/bot/test/bot-post.test.ts` - the option is declared, and a value that is not a word is reported.

## Steps

1. Add a `watched` input to `backOf`, true for a talk's Back.
2. Resolve the mode: the record's `permissionMode`, else the option, else `auto` where `watched` is false.
3. Pass the resolved mode in `startChat` as `config: { permissionMode }`, with no read of the agent's values.
4. Let the host's start check refuse a mode that the Back's agent does not offer.
5. On that refusal, start the Back with no mode and log a problem.
6. Keep in the Front's row the mode the plugin set at the start.
7. At the next message, send `chat/configChanged` with the record's mode where it differs from the row's.
8. Leave a mode the person set on the Back alone while the record's mode stays the same.
9. Leave the agent and model change to `agentChange`, as it is.

## Validation

- `packages/bot/test/bot-wake.test.ts`: the record's mode wins over the option.
- Cases: the option applies where the record names none; a watched Back that names none gets no mode.
- Cases: `auto` for an unwatched Back that names none.
- Cases: a start that the host refuses for its mode starts again with none.
- Cases: a mode edit reaches a running Back at its next message.
- Cases: a person's own change stays until the record's mode changes.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

Built on 2026-12-05.
`backOf` takes `watched`, which the optional seam `watched` answers; an absent seam is watched, as every talk is.
The row of each Front keeps `mode`, the mode the plugin last gave its Back.
A running Back's mode moves at the next message only where the bot's mode changed, and the host checks it as it checks a person's.
A mode the bot no longer names leaves the running Back's mode as it is.
Claude's `chatMutable` mode was committed on its own, in `d03d9c252`, before this task.
