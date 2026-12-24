---
title: Bots - what exists today
domain: bots
revalidated: 2026-12-06
---

A bot is a record with a folder, a template and a session that the host starts for it.
The `bot` plugin in `packages/bot` implements it, and [specs/bots.md](../../specs/bots.md) says what it does.
The first bot plans were children of [plugin/52](../plugin/52-a-bot-manages-and-delegates/plan.md), and plugin/47 was a plugin plan.
Softov made this domain on 2026-10-28, and the open bot drafts moved here.

## Glossary

| Term | Meaning |
| --- | --- |
| bot | A `bot://<slug>` record, with its folder, its template and its owner. |
| folder | The working folder of a bot, which holds its `AGENTS.md`. |
| machine | The computer where a bot's sessions run, from the `computer` field. |
| talk | The one `bot-chat` session of a person with a bot. Its default chat is the Front, and its Back is a chat of the same session. |
| Front | The chat where a person and a bot talk. The `bot-chat` agent serves it, with no model. |
| Back | A chat of the talk's session where a harness does a bot's work and replies to the Front with `post_message`. Its `tool` origin names the Front. |
| wake | The start of a Back turn, when a message arrives in the Front. |
| private session | The one session of a bot where no person chats, for each wake with no person behind it. The plugin owns it, and it acts for the bot's owner. |
| wake template | A file under `<configDir>/templates/bots/` that words a wake with no person behind it: `wake-automation.md`, `wake-finished.md` or `wake-mention.md`. |
| group | A group chat: a session of the host's own `group` agent, with no model, whose participants a group store keeps. The host serves it with no plugin. |
| participant | One of a group's entries: a person as `user:<id>`, or what a plugin answers for as `<plugin>:<id>`, such as `bot:<slug>`, with when it speaks and whether it reads. |
| member | A person a session's `members` list names, who sees and writes in it as its owner does. A group's members are the people among its participants. |

## Packages

- [`code://packages/bot`](../../../packages/bot) - the `bot` plugin; its entry point is `src/plugin.ts`, and its contracts file is `src/record.ts`.

## Contracts

- [`code://packages/bot/src/record.ts#L115`](../../../packages/bot/src/record.ts#L115) - `BotRecord`, the shape of a bot that the provider reads and writes.
- [`code://packages/bot/src/wake.ts#L388`](../../../packages/bot/src/wake.ts#L388) - `backOf`, the Back chat of a Front.
- [`code://packages/bot/src/talks.ts`](../../../packages/bot/src/talks.ts) - `botTalks`, the one talk for each bot and person.
- [`code://packages/bot/src/private.ts`](../../../packages/bot/src/private.ts) - `privateSessions`, the one private session for each bot.
- [`code://packages/bot/src/chat.ts#L248`](../../../packages/bot/src/chat.ts#L248) - `CHAT_PROVIDER`, the `bot-chat` provider of a Front.
- [`code://packages/sdk/src/types/groups.ts`](../../../packages/sdk/src/types/groups.ts) - `Participant` and `GroupStore`, the host's group chats.
- [`code://packages/bot/src/mention.ts`](../../../packages/bot/src/mention.ts) - `botMentions`, a call in a group that wakes a bot.

## Runtime path

```
createSession(bot-chat) -> placeSession -> create: bot:chat, one talk, fronts row -> message to the Front -> wake -> backOf: the session's chat by origin, else startChat -> Back turn -> post_message -> Front turn
first wake of a bot -> createSession(bot-chat, ahpd.actsFor: bot owner) on the plugin's connection -> private row -> queued message in its Front -> Back turn, checked as the bot's owner
child_finished on a talk or a private session -> the Back that started the child -> wake-finished.md -> queued message in that Back
automation run on bot-chat with a bot -> runsIn: the private session's Front and wake-automation.md -> beginInChat -> Back turn
group_message that calls a bot participant -> wait mentionDelay -> wake-mention.md with the group's last wakeMessages -> private session -> post_message with chat -> groupPost as bot:<slug>
```

## Tests

- [`code://packages/bot/test`](../../../packages/bot/test) - one file for each module of the plugin, such as `bot-wake.test.ts` and `bot-provider.test.ts`.

## Known gaps

- None known.
