---
title: A group chat wakes a mentioned bot - implemented
date: 2026-12-11
refs:
  - git://21c45b6c6 - the merge of #703
  - "[code://packages/sdk/src/groups/agent.ts](../../../../packages/sdk/src/groups/agent.ts) - `groupAgent`, the host's group chat"
  - "[code://packages/sdk/src/host/groups.ts](../../../../packages/sdk/src/host/groups.ts) - `createGroups`, the one writer of a group's participants and members"
  - "[code://packages/bot/src/mention.ts](../../../../packages/bot/src/mention.ts) - `botMentions`, which wakes a bot that a group message calls"
---

A group chat is now a session the host serves, with no plugin. Its maker adds people and bots as participants. The people become its members, and only they list, read and write it. The daemon keeps each group in a file, and a plugin may take the store over. A message that calls a bot by `@name` wakes the bot's private session after a wait. The bot posts back into the group with `post_message`. A bot that names `group_create` in its tools makes a group for its owner.

## What was built

- [`code://packages/sdk/src/sessions/members.ts#L10-L39`](../../../../packages/sdk/src/sessions/members.ts#L10-L39) - `MEMBERS_KEY`, `checkMembers` and `membersIn`, the member list of a session whose agent declares [`Agent.members`](../../../../packages/sdk/src/types/agent.ts#L1093).
- [`code://packages/sdk/src/types/groups.ts#L19-L96`](../../../../packages/sdk/src/types/groups.ts#L19-L96) - `Speaks`, `Participant`, `Group` and the `GroupStore` port, with [`memoryGroups`](../../../../packages/sdk/src/groups/memory.ts#L10) as the sdk's default and [`HostOptions.groups`](../../../../packages/sdk/src/types/host.ts#L740).
- [`code://packages/sdk/src/groups/agent.ts#L58-L210`](../../../../packages/sdk/src/groups/agent.ts#L58-L210) - `groupAgent`, served as `group` where the host has a group store.
- [`code://packages/sdk/src/host/groups.ts#L41-L115`](../../../../packages/sdk/src/host/groups.ts#L41-L115) - `createGroups`: participants, `members`, posts, and `shutTo` for a participant whose entry reads nothing.
- [`code://packages/sdk/src/groups/participants.ts#L5-L66`](../../../../packages/sdk/src/groups/participants.ts#L5-L66) - `participants`, `ahpd.participant` and `ahpd.replyTo`, read in `createSession` at [`sessionmethods.ts#L1521-L1527`](../../../../packages/sdk/src/host/sessionmethods.ts#L1521-L1527).
- [`code://packages/sdk/src/types/plugin.ts#L1381-L1400`](../../../../packages/sdk/src/types/plugin.ts#L1381-L1400) - `groupParticipants`, `groupMessages`, `groupPost`, `groupSetParticipant` and `groupsWith`, and `registerGroups` at [L1754](../../../../packages/sdk/src/types/plugin.ts#L1754).
- [`code://packages/sdk/src/types/events.ts#L225-L248`](../../../../packages/sdk/src/types/events.ts#L225-L248) - `GroupMessageEvent` and `ParticipantsChangedEvent`.
- [`code://packages/server/src/groupstore.ts#L30-L98`](../../../../packages/server/src/groupstore.ts#L30-L98) - `fileGroups`, one JSON-lines file for each group under `<configDir>/groups/`, handed to the host at [`run.ts#L1718`](../../../../packages/server/src/commands/run.ts#L1718).
- [`code://packages/bot/src/mention.ts#L94-L164`](../../../../packages/bot/src/mention.ts#L94-L164) - `botMentions`: one wait for each group and bot, and `wake-mention.md` filled with the messages.
- [`code://packages/bot/src/groups.ts#L39-L72`](../../../../packages/bot/src/groups.ts#L39-L72) - `groupReads` copies a bot's `readsGroups` onto its entries as `reads`.
- [`code://packages/bot/src/bottools.ts#L275-L310`](../../../../packages/bot/src/bottools.ts#L275-L310) - `group_create`, checked for the owner and the talker as `bot_create` is.
- [`code://packages/bot/src/post.ts`](../../../../packages/bot/src/post.ts) - `post_message` with `chat` posts into a group the bot is a participant of.
- `docs/sdk/SESSIONS.md`, `docs/plugins/PLUGINS.md`, `docs/plugins/BOTS.md`, `.project/specs/groups.md`, `bots.md`, `sessions-and-chats.md`, `plugin-contract.md`, `00-bots.md` and `docs/updates/v0_17.md` - members, group chats, the port, the events, the bot's group settings and the release notes.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #703, merged 2026-12-06; all 18 CI checks passed.
- `packages/sdk/test/session-members.test.ts`, 6 cases: a member list, its shape, and who changes it.
- `packages/sdk/test/groups.test.ts`, 10 cases: a group made, its participants and members, a person outside it refused, and the store.
- `packages/sdk/test/plugin-groups.test.ts`, 6 cases: the plugin calls, their check of kind, and the two events.
- `packages/sdk/test/session-participant.test.ts`, 6 cases: `ahpd.participant`, and a group shut to a participant that reads nothing.
- `packages/server/test/groupstore.test.ts`, 4 cases: a restart keeps a group's head, participants and messages.
- `packages/bot/test/bot-mention.test.ts`, 11 cases: a mention, the wait, a reply, and the messages block.
- `packages/bot/test/bot-groups.test.ts`, 6 cases: a post into a group, and a post into one the bot is not in refused.
- `packages/bot/test/bot-record.test.ts`, `bot-tools.test.ts` and `bot-post.test.ts`: the three record fields, `group_create`, and `post_message` with `chat`.

## Departures from the plan

- Task 09 step 5: the host fires `group_message` for each message a group keeps, a person's and a post. It fires no `message` for a post, because only `group_message` carries the participant and the reply link.
- Task 06 named `docs/server/PLUGINS.md`, which does not exist; the plugin page is `docs/plugins/PLUGINS.md`.
- Task 10 shuts every group the participant is not in with `reads` on, after Softov chose "Only its own groups" on 2026-12-06.
- The group agent is never the default agent, and a nested session never runs on it.

## Left for later

- none
