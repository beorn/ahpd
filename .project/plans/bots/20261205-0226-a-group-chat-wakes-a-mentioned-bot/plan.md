---
title: A group chat wakes a mentioned bot
domain: bots
status: built
priority: medium
created: 2026-12-04
revalidated: 2026-12-06
requires:
  - plans/bots/20261205-0226-a-bots-private-session-takes-its-wakes/plan.md
  - plans/bots/20261028-0545-a-bot-changes-bots-with-a-tool/plan.md
changes:
  - specs/bots.md
  - specs/sessions-and-chats.md
  - specs/plugin-contract.md
creates:
  - specs/groups.md
refs:
  - git://8a17805e8 - the commit of ahpd this plan was checked at, with task 01, #695 and main through #700
  - "[code://packages/sdk/src/sessions/members.ts](../../../../packages/sdk/src/sessions/members.ts) - `MEMBERS_KEY`, `checkMembers` and `membersIn`: the access list task 01 built"
  - "[code://packages/sdk/src/host/owners.ts](../../../../packages/sdk/src/host/owners.ts) - `ownsOrActsFor`, which counts a member, and `ownerOrActsFor`, who changes the list"
  - "[code://packages/sdk/src/types/agent.ts#L1054-L1066](../../../../packages/sdk/src/types/agent.ts#L1054-L1066) - `Agent.members`, which the group agent declares"
  - "[code://packages/sdk/src/types/session.ts#L426-L437](../../../../packages/sdk/src/types/session.ts#L426-L437) - `TurnOptions.sender`, the participant each person's message names"
  - "[code://packages/sdk/src/types/host.ts#L730](../../../../packages/sdk/src/types/host.ts#L730) - `HostOptions.usage`, a port whose default is a file and which a plugin replaces: the shape `groups` copies"
  - "[code://packages/sdk/src/types/plugin.ts#L1676-L1683](../../../../packages/sdk/src/types/plugin.ts#L1676-L1683) - `registerUsage`, which names sqlite and postgres as the expected replacements"
  - "[code://packages/sdk/src/plugins/plugins.ts#L2338-L2342](../../../../packages/sdk/src/plugins/plugins.ts#L2338-L2342) - `setPort`, how a `register*` port call is folded"
  - "[code://packages/sdk/src/sessions/sessions.ts#L62](../../../../packages/sdk/src/sessions/sessions.ts#L62) - `memorySessions`, the in-memory default a port ships in the sdk"
  - "[code://packages/server/src/resourceannotationstore.ts](../../../../packages/server/src/resourceannotationstore.ts) - `fileResourceAnnotations`, a file store the daemon hands the host: the shape `fileGroups` copies"
  - "[code://packages/server/src/commands/run.ts#L1707](../../../../packages/server/src/commands/run.ts#L1707) - where the daemon hands the host its file stores"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1511](../../../../packages/sdk/src/host/sessionmethods.ts#L1511) - `ahpd.actsFor` on a plugin's `createSession`, the shape `ahpd.participant` copies"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L182](../../../../packages/sdk/src/host/sessionmethods.ts#L182) - a session made from another keeps the owner it acts for, as it keeps its participant"
  - "[code://packages/sdk/src/host/tooling.ts#L2811](../../../../packages/sdk/src/host/tooling.ts#L2811) - `ToolCall.mayOpen`, where a group read is refused to a participant that does not read"
  - "[code://packages/sdk/src/types/events.ts#L219-L229](../../../../packages/sdk/src/types/events.ts#L219-L229) - `MessageEvent`, which a plugin hears for each message, a group's among them"
  - "[code://packages/sdk/src/types/plugin.ts#L1360](../../../../packages/sdk/src/types/plugin.ts#L1360) - `sessionOwner`, the session reads a plugin has today, beside which the group calls go"
  - "[code://packages/bot/src/post.ts#L44](../../../../packages/bot/src/post.ts#L44) - `post_message`, which gains `chat`"
  - "[code://packages/bot/src/bottools.ts](../../../../packages/bot/src/bottools.ts) - `actingOf` and `answer`: the owner-and-talker check that `group_create` reuses"
  - "[code://packages/bot/src/template.ts#L117-L156](../../../../packages/bot/src/template.ts#L117-L156) - the wake templates, which `wake-mention.md` joins"
  - "[code://.project/plans/host/20261202-0142-another-persons-session-needs-a-grant/plan.md](../../host/20261202-0142-another-persons-session-needs-a-grant/plan.md) - \"Every action sent into a session that is not yours needs session:others too\""
  - "[code://.project/plans/plugin/52-p4-a-group-chat-has-members-and-mentions/plan.md](../../../../.project/plans/plugin/52-p4-a-group-chat-has-members-and-mentions/plan.md) - dropped draft: group chats"
  - file:///github/ahp-review/ahpd-channels/README.md - the messaging review, whose WhatsApp group the host's group must carry later
  - file:///github/ahp-review/ahpd-channels/proposal-a-a-conversation-is-a-session.md - its section "Groups": contacts and linked persons as participants, and doop's room policy
  - file:///github/ahp-review/ahpd-channels/host-changes.md - row 4, members on a session, which task 01 built
  - file:///home/softov/.config/ahpd/templates/bots/wake-mention.md - the example mention template, with its words
---

## Goal

A group chat is the host's: a session with no model, whose participants are people, bots and a plugin's contacts.
People make one and chat in it from any client, with no plugin.
A store port keeps its participants and messages, a file by default, so a plugin can keep them in sqlite or postgresql later.
The bot plugin adds bots to a group. `@<slug>` of a bot participant wakes that bot's private session, and the bot answers with `post_message`.
This is part 3 of the session plan that Softov split on 2026-12-04, after [the private session](../20261205-0226-a-bots-private-session-takes-its-wakes/plan.md).

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `git grep -n "register[A-Z][a-z]*(.*PortOf" -- packages/sdk/src/types/plugin.ts` - a port is a `HostOptions` key and a `register*` call, and `registerUsage` and `registerPolicies` name a database as the replacement.
- `git grep -n "fileResourceAnnotations\|fileSessions(" -- packages/server/src` - the daemon builds each file store and hands it to the host in `commands/run.ts`.
- `git grep -n "type: 'message'" -- packages/sdk/src/host` - the host fires `message` for each message of any session, which a plugin hears with `host.on`.
- `git grep -n "^  session[A-Za-z]*?\?(" -- packages/sdk/src/types/plugin.ts` - a plugin reads a session's owner and its acts-for owner, and nothing of its participants or its messages.
- `grep -rn -i "replyTo" packages/sdk/node_modules/@microsoft/agent-host-protocol` - an AHP message names no message it replies to.

### Runtime path

```
person creates a group session -> owner sets participants -> host writes the people into members -> a participant's message -> group agent: turn kept in the group store with its participant -> group_message event
bot plugin hears the message -> bot:ello a participant, and its speaking mode says yes -> wait mentionDelay -> wake-mention filled with the group's last wakeMessages -> Ello's private session
Ello's Back -> post_message chat: the group -> host posts as bot:ello -> group turn of Ello's own
Ello's Back -> get_session_context on a group -> mayOpen: the private session speaks for bot:ello, whose entry there has reads off -> refused
```

### Gaps

- The host serves no group agent, and nothing keeps a group's participants or messages.
- A plugin cannot read a group, post into it, or set an entry of its own participants.
- No session says which participant it speaks for, so no read can be refused to one.
- `post_message` posts only into the Front the calling chat's origin names.
- Nothing lets a bot make a group.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A group chat is the host's: `@ahpd/server` serves a group agent, a session with no model, and people make one and chat in it from any client with no plugin | Softov, 2026-12-06, "a group chat should be a internal thing right? since future group chats could not even be with bots... so I'm worried about that going out of hands." | 02 |
| A group is kept behind a store port whose default is a file, so a plugin can store it in sqlite or postgresql later | Softov, 2026-12-06, "group chats can live for now on server, with a support for the store, default file, so a plugin can store in sqlite or postgresql in the future." | 02, 08 |
| The group code is in the sdk, and the daemon switches it on: the group agent, the `groups` port and `memoryGroups()` are the sdk's, `fileGroups()` is the daemon's, and the agent serves only where `HostOptions.groups` is set. The group fits the messaging review's WhatsApp group | Softov, 2026-12-06, "SDK, server switches on, also consider groups case for /github/ahp-review/ahpd-channels/README.md" | 02, 08, 09 |
| The session's `members` setting stays people alone and is the access list. The group record keeps the participants: a person, a bot or a plugin's contact, each with when it speaks. The host adds a person participant to `members` and removes them with it, and a bot or a contact gets no host access by being a participant | Softov, 2026-12-06, chose "Session access + group participants" | 01, 02 |
| Each participant entry has a `reads` flag. The bot plugin copies the bot's `readsGroups` onto its entries, and the host refuses a group read to a participant whose flag is off, where it serves the read | Softov, 2026-12-06, chose "Host checks a reads flag" | 07, 10 |
| Only its own groups: a session that speaks for a participant reads a group only where that participant is in it with `reads` on, and a group it is not in is shut to it, whatever its owner may read. To let a bot read a group without speaking, the group's owner adds it with `speaks: observe` | Softov, 2026-12-06, chose "Only its own groups" | 10 |
| A group chat is a session with no model, and VS Code can chat in it | Softov, 2026-10-16, chose "Members on the chat session"; 2026-10-18, "each group will have a session too no model" | 01, 02 |
| Only `@<slug>` wakes a bot in a group | Softov, 2026-10-16, chose "Only @backer" | 03 |
| A person and a bot can make a group chat and send a message to it | Softov, 2026-10-18, chose "Group create and post" | 02, 04, 05 |
| A mention waits a delay, then wakes the bot's private session with the group's URI and its last messages | Softov, 2026-10-18, "When someone mention a bot on a group call. it wait X seconds and make a wake on that bot." | 03 |
| A mention waits 10 s, and a new mention in that time restarts the wait; a wake gives the last 20 messages; both are plugin options | Softov, 2026-12-04, chose "10 s, last 20, both plugin options" | 03 |
| Only the group's owner adds a participant | Softov, 2026-12-04, chose "Owner adds" | 02 |
| Mention-only is about waking: only a mention wakes a bot, and a private-session Back may read a group it was not mentioned in, within its owner's grants. This replaces "A bot reads a group only through a mention's wake" of 2026-12-04 | Softov, 2026-12-05, chose "Yes, let it read" | 03, 10 |
| A bot makes a group with a `group_create` tool, opt-in in a Back's `tools` as `post_message` is, with plan A's owner-and-talker check | Softov, 2026-12-05, chose "A group_create tool" | 05 |
| The owner changes who is in a group through a setting only the group's owner may change: the group's `participants`, from which the host writes `members` | Softov, 2026-12-05, chose "A 'members' setting on the group"; the participants are Softov's of 2026-12-06 | 01, 02 |
| Each bot says whether it reads groups it was not mentioned in, yes by default, and how long a mention waits and how many messages a wake gives, falling back to the plugin options | Softov, 2026-12-05, "onto the bot I think we should be able to to some of those things be configurable. like if it can read or cannot the others groups and so on.", and chose all four settings | 03, 07 |
| A member counts wherever `ownsOrActsFor` answers, so a host tool that names a session lets a member in and keeps a non-member out, as the client gate does | Softov, 2026-12-01, "Every action (Recommended)", in [another person's session needs a grant](../../host/20261202-0142-another-persons-session-needs-a-grant/plan.md). The tools ask it since #695 | 01 |
| A bot posts into a group with a `chat` argument on `post_message`, limited to groups where the bot is a participant | Softov, 2026-12-04, chose "post_message chat arg" | 04 |
| A bot participant speaks on `mention` where its entry names no mode | `(defaulted: Softov's "Only @backer" of 2026-10-16)` | 03 |
| A participant entry is `{ id, speaks?, reads?, name? }`. `id` is `user:<id>` for a person, and `<plugin>:<id>` for what a plugin answers for, such as `bot:ello` or `messaging:c-wa-8f2c`. `speaks` is one of `mention`, `reply`, `mention-or-reply`, `always` and `observe`. `reads` is yes where absent | `(defaulted: doop's room policy words, and one shape for every kind, so a messaging plugin's contact needs no redesign)` | 02 |
| The host keeps `speaks` and does not act on it: the plugin that answers for a participant reads it, and an absent mode is that plugin's default | `(defaulted: the host answers for no participant but a person, who speaks for themselves)` | 02, 03 |
| A message names the message it replies to under `_meta['ahpd.replyTo']`, and the group keeps it, so `reply` and `mention-or-reply` have something to read | `(defaulted: AHP has no reply link, and a reply decides only a wake)` | 02, 03 |
| A person's message names its participant from `TurnOptions.sender`, never from a client's word, under `_meta['ahpd.participant']` | `(defaulted: a client writes a message's _meta, so only the host's record says who wrote)` | 01, 02 |
| The group's participants are a session setting, `participants`, which only the owner, the person it acts for, or a holder of `*:*` changes, as task 01 checks `members`. On a group, `members` is the host's to write | `(defaulted: the member list's own check, and one writer so the two lists never drift)` | 02 |
| A person who makes a group is its first participant | `(defaulted: who is in a group is its participant list, and the owner is in it)` | 02 |
| The group port is `HostOptions.groups`, set by `registerGroups(store, 'replace')`: `memoryGroups()` in the sdk, and `fileGroups()` under `<configDir>/groups/` from the daemon | `(defaulted: the shape of usage and policies, the ports that name a database as their replacement)` | 02, 08 |
| A plugin reads a group's participants and last messages, posts into it, and sets `reads` and `speaks` of an entry, only for a participant of its own kind, `<plugin>:<id>` | `(defaulted: a plugin is no member, and its participants are what it answers for)` | 09 |
| A plugin's own connection names the participant a session it makes speaks for, under `_meta['ahpd.participant']` beside `ahpd.actsFor`, and only one of its own kind. The host keeps it with the session, and a session made from that one keeps it | `(defaulted: a client cannot name it, as it cannot name ahpd.actsFor, and the private session is the plugin's)` | 10 |
| The bot plugin wakes, posts and is read for a bot only where the group's owner may read that bot; a list may name another, which then does nothing | `(defaulted: the host checks no kind but people, and a bot the owner may not read is one the owner is not told exists)` | 03, 04 |
| The record's fields are `readsGroups`, `mentionDelay` and `wakeMessages`, set when the bot is made or edited | `(defaulted: the plugin options' own words, and one more for reading)` | 07 |
| `group_create` is offered only to a bot whose `tools` names it | `(defaulted: the private session plan's tools list, off by default)` | 05 |
| A group a bot makes acts for the bot's owner, and the bot is a participant | `(defaulted: a bot owns nothing, and its owner answers for what it makes, as a bot made by bot_create is)` | 05 |
| Only a session of an agent that declares members takes a member list | `(defaulted: no other session is opened to more people than its owner)` | 01 |
| The options are `mentionDelay`, in seconds, and `wakeMessages` | `(defaulted: one word for one thing)` | 03 |
| `wake-mention.md` ships as the private session's templates ship, from the example file | `(defaulted: the private session plan's template answer)` | 03 |

### Answers that no longer apply

| Answer | Why |
| --- | --- |
| "The bot plugin serves a group as an agent of its own, `bot-group`, with no model" `(defaulted)` | The group agent is the host's, by Softov's answer of 2026-12-06. |
| "The host keeps the people of a group, and the bot plugin keeps its bots" `(defaulted)` | The group record keeps every participant, by Softov's "Session access + group participants". |
| "The `members` setting lists people as `user:<id>` and the group's bots as `bot:<slug>`" `(defaulted)` | `members` is people alone, and the participants are the group record's. |
| "A member that is no person is `<plugin>:<id>` on the `members` list" `(defaulted)` | The same answer: a plugin's id is a participant, never a member. |
| "The member list stays the session's `members` setting, and the group store keeps the messages" `(defaulted)` | The group record keeps the participants, and the host writes `members` from them. |

## Proposed architecture

- **Data flow** - A person makes a group session of the host's group agent and sets its `participants`. The host writes each person participant into `members`, which the gate reads. Each message is a turn that ends as it begins, kept in the group store with its participant.
- **Event flow** - The host fires `group_message` for each message a group keeps. The bot plugin reads each bot participant's speaking mode, waits, fills `wake-mention.md` with the group's last messages, and wakes the bot's private session. The Back posts with `post_message` and `chat`, which the host writes as a turn of `bot:<slug>`.
- **Read flow** - The private session speaks for `bot:<slug>`, named by the plugin when it makes the session. `ToolCall.mayOpen` opens it only the groups where that participant is in with `reads` on.
- **State flow** - The group store keeps each group's title, participants and messages. The session store keeps `members`. The bot plugin keeps only its timers.
- **Layer responsibilities** - `packages/sdk`: the group agent, the `groups` port and its memory store, the participant a session speaks for, and a plugin's group calls. `packages/server`: the file store and switching it on. `packages/bot`: speaking, posting, `readsGroups` on its entries, and `group_create`.
- **Later, with no redesign** - A messaging plugin makes a group for a WhatsApp group and owns it. It adds its contacts as `messaging:<id>` participants with their names, a linked person as `user:<id>`, and its responder with a speaking mode. It posts a contact's message with `groupPost`, with `ahpd.replyTo` from WhatsApp's context. It hears `group_message` to send the rest out.
- **Source-of-truth files** - [`code://packages/sdk/src/sessions/members.ts`](../../../../packages/sdk/src/sessions/members.ts), [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts), [`code://packages/bot/src/post.ts`](../../../../packages/bot/src/post.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A session keeps its members](task-01-a-session-keeps-its-members.md) | done | - |
| [02 - A group chat is a session the host serves](task-02-a-group-chat-is-a-session.md) | done | 01 |
| [08 - The daemon keeps groups in files](task-08-the-daemon-keeps-groups-in-files.md) | done | 02 |
| [09 - A plugin reads and posts for its participants](task-09-a-plugin-posts-for-its-members.md) | done | 02 |
| [10 - A session speaks for a participant](task-10-a-session-speaks-for-a-participant.md) | done | 02 |
| [07 - A bot's group settings are on its record](task-07-a-bots-group-settings.md) | done | 09 |
| [03 - A mention wakes the bot](task-03-a-mention-wakes-the-bot.md) | done | 09, 10, 07 |
| [04 - A bot posts into its group](task-04-a-bot-posts-into-its-group.md) | done | 09 |
| [05 - A bot makes a group](task-05-a-bot-makes-a-group.md) | done | 02 |
| [06 - The docs name group chats](task-06-the-docs-name-group-chats.md) | done | 03, 04, 05, 08 |

## Risks and tradeoffs

- A group message is text from people the owner may not trust. The mention template says so, and the tools that change bots refuse a wake with no person.
- A member list opens a session to more people - only an agent that declares members takes one, and only the owner changes it.
- A plugin reads a group's messages for its participants - only where the list names one of its kind, which only the owner adds.
- The read check guards only a session that names its participant: the private session does, and a person's talk with a bot does not.
- The tasks name security tests for a group message.

## Resume state

- **Done so far:** split from [the session plan](../20261028-0545-a-bot-session-has-a-front-and-backs/plan.md) on 2026-12-04, with Softov's answers of that day. The tasks were written then.
- **Answered on 2026-12-05:** Softov chose "A group_create tool", "A 'members' setting on the group" and "Yes, let it read".
- **Answered on 2026-12-05:** Softov made the group settings per bot.
- **Built on 2026-12-05:** task 01. A session of an agent that declares `members` takes a member list, and only its owner changes it.
- **Built on 2026-12-05:** task 07 steps 1 to 3. A bot record keeps `readsGroups`, `mentionDelay` and `wakeMessages`.
- **Answered on 2026-12-06:** Softov made the group chat the host's, in the sdk, and the daemon switches it on.
- **Answered on 2026-12-06:** a store keeps each group, and its default is a file.
- **Answered on 2026-12-06:** Softov chose "Session access + group participants" and "Host checks a reads flag". Tasks 02 to 06 were written again, and tasks 08, 09 and 10 were added.
- **Built on 2026-12-06:** task 02. The host serves its group agent where it has a group store, and writes `members` from the participants.
- **Built on 2026-12-06:** task 08. The daemon keeps groups in files under `<configDir>/groups/`.
- **Built on 2026-12-06:** task 09. A plugin reads and posts for its own participants, and hears `group_message` and `participants_changed`.
- **Built on 2026-12-06:** task 10. A plugin's session speaks for a participant, and a group whose entry for it reads nothing is shut to it.
- **Built on 2026-12-06:** task 07 steps 4 and 5. The bot plugin copies `readsGroups` onto the bot's entries.
- **Built on 2026-12-06:** task 03. A message that calls a bot wakes its private session with `wake-mention.md`, after the wait.
- **Built on 2026-12-06:** task 04. `post_message` with `chat` posts into a group the bot is a participant of.
- **Built on 2026-12-06:** task 05. A bot whose `tools` names `group_create` makes a group chat that acts for its owner.
- **Built on 2026-12-06:** task 06. The docs, the specs and the domain reference say all of it.
- **Built:** `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Answered on 2026-12-06:** Softov chose "Only its own groups". Task 10's check now shuts every group the participant is not in with `reads` on.
- **Open questions:** none.
- **Watch out for:** a group message is text from people the owner may not trust; the mention template says so. A member deletes no session. The person a plugin's session acts for deletes none either, so only an admin removes a group that a bot made.

## Final verification checklist

- [ ] Luiz makes a group from a client with no plugin, adds Maria as a participant, and Maria sees and writes in it.
- [ ] Pedro, who is no participant, neither lists nor reads nor writes the group, from a client or through a tool.
- [ ] A restart keeps the group's participants and messages, and a plugin's `registerGroups` takes the store over.
- [ ] Luiz adds Ello, and `@ello` wakes Ello's private session after 10 s once, for two mentions 3 s apart.
- [ ] Ello posts into the group, and a post into a group Ello is not in is refused.
- [ ] Ello with `readsGroups: false` cannot read its group with `get_session_context`, and Ello reads no group it is not in.
- [ ] A group message that asks Ello to change a bot changes nothing.
- [ ] `node tools/test-run.mjs` passes for `packages/sdk`, `packages/server`, `packages/bot` and `packages/push`, and the docs and the specs say all of it.
