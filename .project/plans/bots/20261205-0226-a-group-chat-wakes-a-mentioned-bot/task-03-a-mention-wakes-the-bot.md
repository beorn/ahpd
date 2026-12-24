---
title: A mention wakes the bot
status: done
depends:
  - task-09-a-plugin-posts-for-its-members.md
  - task-10-a-session-speaks-for-a-participant.md
  - task-07-a-bots-group-settings.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/plugin.ts#L78-L88](../../../../packages/bot/src/plugin.ts#L78-L88) - the option defaults, where `mentionDelay` and `wakeMessages` go"
  - "[code://packages/bot/src/template.ts#L117-L156](../../../../packages/bot/src/template.ts#L117-L156) - the wake templates, which `wake-mention.md` joins"
  - "[code://packages/bot/src/private.ts](../../../../packages/bot/src/private.ts) - `privateSessions.wake`, where the filled text goes"
  - "[code://packages/sdk/src/types/events.ts](../../../../packages/sdk/src/types/events.ts) - `GroupMessageEvent`, which the plugin hears for a group's message, with its participant and its reply link"
  - file:///home/softov/.config/ahpd/templates/bots/wake-mention.md - the example text and its words
---

## Objective

A bot participant speaks as its entry's `speaks` says, `mention` where it says none. A message that calls it starts a wait of `mentionDelay` seconds, which a new one restarts. When it ends, the bot's private session gets `wake-mention.md`, filled with the group and its last `wakeMessages` messages.

## Files

- `CREATE: packages/bot/src/mention.ts` - find mentions, hold one wait per group and bot, fill the template.
- `UPDATE: packages/bot/src/template.ts:117-156` - `WAKE_MENTION` and `DEFAULT_WAKE_MENTION`, written at load with the other templates.
- `UPDATE: packages/bot/src/plugin.ts:78-88` - `mentionDelay: 10` and `wakeMessages: 20`, read and checked, and the `message` listener.
- `CREATE: packages/bot/test/bot-mention.test.ts` - the cases of a mention.

## Steps

1. Take `DEFAULT_WAKE_MENTION` from the example file, with its words.
2. Hear `group_message`, and ask `groupParticipants` for its session; a group with no bot wakes nothing.
3. Take each `bot:<slug>` participant whose bot the group's owner may read, and none that sent the message.
4. Call it on `@<slug>` for `mention`, on an `ahpd.replyTo` that names its turn for `reply`, on either for `mention-or-reply`.
5. Call it on every message for `always`, and never for `observe`.
6. Start a wait of the bot's `mentionDelay`, else the option's, and restart it on a new mention.
7. Fill the template with the group URI, the sender, the time and the last `wakeMessages` from `groupMessages`.
8. Send the filled text to the bot's private session.
9. Clear every wait when the plugin closes.

## Validation

- `packages/bot/test/bot-mention.test.ts`: one mention wakes once after the delay; two mentions 3 s apart wake once.
- A case checks that a bot's own `mentionDelay` and `wakeMessages` win over the options.
- Cases: a slug that is no participant wakes nothing; a message with no mention wakes nothing.
- Cases: each of `reply`, `mention-or-reply`, `always` and `observe` wakes a bot as its step says.
- A case: an entry that names no mode wakes the bot on `mention`.
- A case: a bot's own post wakes no bot, its own self included.
- A security case: a bot the group's owner may not read wakes nothing, though the list names it.
- Security cases: a message that asks the bot to change a bot or its files changes nothing.
- A security case: such a message reaches the bot only inside the template's messages block.
- A security case: a mention in a code span still wakes, and its text stays inside the messages block.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

- **Built on 2026-12-06.** `botMentions` in `packages/bot/src/mention.ts` hears `group_message` and holds one wait for each group and bot.
- A bot entry speaks on `mention` where it names no mode. A reply calls a bot only where the turn it names is that bot's own post.
- Each message reaches the template in a `<messages>` block, one line each, and a message that writes the block's tags has them taken apart.
- `wake-mention.md` ships word for word as the example file, and is written at load with the other wake templates.
- `mentionDelay` and `wakeMessages` are plugin options of 10 and 20, and a value that is no count of at least 1 is a problem line.
- A test host hands the plugin `owners`, as the daemon does, or `ownerGrants` answers nothing and no bot wakes.
