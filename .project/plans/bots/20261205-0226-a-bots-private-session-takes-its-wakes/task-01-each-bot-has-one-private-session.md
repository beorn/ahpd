---
title: Each bot has one private session
status: done
depends:
  - task-07-a-plugin-session-acts-for-an-owner.md
layer: "packages/bot"
refs:
  - "[code://packages/webhook/src/plugin.ts#L235-L290](../../../../packages/webhook/src/plugin.ts#L235-L290) - `makeSession` and `session`, the plugin-owned session the private one copies"
  - "[code://packages/bot/src/names.ts#L181](../../../../packages/bot/src/names.ts#L181) - `FrontSessions`, the row form to copy"
  - "[code://packages/bot/src/wake.ts#L118-L122](../../../../packages/bot/src/wake.ts#L118-L122) - the wake's `watched` seam, which part 1 built"
  - "[code://packages/bot/src/chat.ts#L549-L557](../../../../packages/bot/src/chat.ts#L549-L557) - `talkFor`, which keeps a plugin's session out of the talks"
---

## Objective

The bot plugin keeps one private session for each bot, a `bot-chat` session on its own connection. A row names it, and the bot's first wake makes it. Its Back starts in the mode the bot names, else its agent's default, as task 08 says.

## Files

- `CREATE: packages/bot/src/private.ts` - `privateSessions`: the session of one bot, made or read from its row, and a wake sent to it.
- `UPDATE: packages/bot/src/names.ts:181` - the row of each bot's private session, beside `FrontSessions`.
- `UPDATE: packages/bot/src/wake.ts:118-122` - answer `watched` false for a bot's private session.
- `UPDATE: packages/bot/src/plugin.ts` - build `privateSessions` on the plugin's connection, and hand it to the wake.
- `CREATE: packages/bot/test/bot-private.test.ts` - the cases of the private session.

## Steps

1. Name the bot's owner as the owner the session acts for, as task 07 lets a plugin.
2. Add a row for each bot's private session in `names.ts`, apart from the `fronts` rows.
3. Make the session with `createSession` on the plugin's connection: provider `bot-chat`, `config: { bot }`.
4. Make no session for an owner the host cannot resolve, and write a problem line.
5. Make it at the bot's first wake, and again where `host.sessionOwner` answers nothing.
6. Hold one making per bot, so two wakes together make one session.
7. Send a wake as a message into the session's Front, as a person's message reaches a Front.
8. Answer the wake's `watched` seam false for the private session's URI.
9. Remove the row with the bot's other rows when a person removes the bot.

## Validation

- `packages/bot/test/bot-private.test.ts`: the first wake makes the session; the second uses it.
- Cases: two wakes together make one session; the plugin makes a lost session again; removing the bot removes the row.
- A case checks that the host answers a Back's tool call in the private session as the bot's owner.
- A case checks that a bot with a `team:` owner gets no private session, and a problem line.
- A case checks that the private session's Back starts in its agent's default where the bot names no mode.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

- `private.ts` keeps one private session for each bot, in the row `bots/<slug>/private`, and sends a wake as a queued message into its Front.
- The plugin makes the session on its own connection, with `ahpd.actsFor` set to the bot's owner.
- The host checks that owner's `session:create` and use of `bot-chat`, so the plugin's entry still needs no grants.
- `bot-chat` lets the bot plugin's own connection read every bot when it makes a private session.
- The wake's `watched` seam answers false for a private session, whose Back is titled `@main/<bot>/private`.
- Step 1 of task 08 is built here, because this task's validation needs it.
- A Back starts in the bot's mode, else the plugin option, else its agent's default.
- A bot's delete removes its folder, and the row with it, so the plugin only forgets the session it held.
- `bot-private.test.ts` checks the row, the owner the session acts for, and the Back's mode on a host with users. The tool call as the owner is proved by `plugin-session-acts-for.test.ts`.

