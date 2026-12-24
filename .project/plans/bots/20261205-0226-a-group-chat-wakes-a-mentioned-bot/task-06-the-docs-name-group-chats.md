---
title: The docs name group chats
status: done
depends:
  - task-03-a-mention-wakes-the-bot.md
  - task-04-a-bot-posts-into-its-group.md
  - task-05-a-bot-makes-a-group.md
  - task-08-the-daemon-keeps-groups-in-files.md
layer: "docs, .project"
refs:
  - "[code://docs/plugins/BOTS.md](../../../../docs/plugins/BOTS.md) - the bot plugin's page"
  - "[code://docs/sdk/SESSIONS.md](../../../../docs/sdk/SESSIONS.md) - session grants, which gain members"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - the ports a plugin takes over and its events, which gain the group calls"
  - "[code://.project/specs/bots.md](../../../specs/bots.md) - the bots spec"
  - "[code://.project/plans/bots/00-bots.md](../00-bots.md) - the domain reference"
---

## Objective

The docs and the specs say what a group is, who sees it, and where its messages are kept. They say how a bot joins a group, how a mention wakes it, and how it posts and makes one.

## Files

- `UPDATE: docs/sdk/SESSIONS.md` - a session's members and what they may do, the group agent, its participants, and `ahpd.participant`.
- `UPDATE: docs/plugins/PLUGINS.md` - `registerGroups`, the group calls, `ahpd.participant` and the two group events.
- `UPDATE: docs/plugins/BOTS.md` - a bot in a group, mentions, the two options, the bot's three group fields, `post_message`'s `chat` and `group_create`.
- `CREATE: .project/specs/groups.md` - scenarios "A group chat", "Participants and members", "Who reads a group" and "A plugin's participant posts".
- `UPDATE: .project/specs/sessions-and-chats.md` - a session's members, and the participant a plugin's session speaks for.
- `UPDATE: .project/specs/plugin-contract.md` - `registerGroups`, the five group calls and `participants_changed`.
- `UPDATE: .project/specs/bots.md` - scenarios "A mention wakes a bot", "A bot posts into a group" and "A bot makes a group".
- `UPDATE: .project/plans/bots/00-bots.md` - the glossary's group, member and participant, and the known gaps.
- `UPDATE: docs/updates/v0_17.md` - one line for each change a person sees, or the next release's file where one exists.

## Steps

1. Write the member rule and the group agent in `docs/sdk/SESSIONS.md`.
2. Write `registerGroups`, the group calls and the events in `docs/plugins/PLUGINS.md`.
3. Write a bot in a group in `docs/plugins/BOTS.md`.
4. Write `specs/groups.md` from the spec template, and change the three specs the plan's `changes` names.
5. Add "group", "member" and "participant" to the domain glossary, and remove the line from *Known gaps*.
6. Run the prose linter on the `.project` files.

## Validation

- `node tools/test-run.mjs packages/bot` passes, `bot-docs.test.ts` among them.
- The prose linter reports nothing on the `.project` files.

## Resume

- **Built on 2026-12-06.** `docs/sdk/SESSIONS.md` has *Members* and *Group chats*, and `docs/plugins/PLUGINS.md` the port, the calls, `ahpd.participant` and the two events.
- `docs/plugins/BOTS.md` has *A bot in a group chat*, the three record fields, the third wake template and the two options.
- The plugin page is `docs/plugins/PLUGINS.md`; the task named `docs/server/PLUGINS.md`, which does not exist.
- `specs/groups.md` is new, and `specs/bots.md`, `specs/sessions-and-chats.md` and `specs/plugin-contract.md` gained their scenarios.
- The domain reference has *group*, *participant* and *member*, and its known gaps are none. The line on bot tools was stale since #687.
