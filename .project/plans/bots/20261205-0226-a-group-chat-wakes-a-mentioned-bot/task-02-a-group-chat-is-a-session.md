---
title: A group chat is a session the host serves
status: done
depends:
  - task-01-a-session-keeps-its-members.md
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/types/agent.ts#L1054-L1066](../../../../packages/sdk/src/types/agent.ts#L1054-L1066) - `Agent.members`, which the group agent declares"
  - "[code://packages/sdk/src/types/session.ts#L426-L437](../../../../packages/sdk/src/types/session.ts#L426-L437) - `TurnOptions.sender`, the participant each person's message names"
  - "[code://packages/sdk/src/host/actions.ts](../../../../packages/sdk/src/host/actions.ts) - the owner check on `members`, which `participants` shares"
  - "[code://packages/sdk/src/types/host.ts#L730](../../../../packages/sdk/src/types/host.ts#L730) - `HostOptions.usage`, the port shape `groups` copies"
  - "[code://packages/sdk/src/types/plugin.ts#L1676-L1683](../../../../packages/sdk/src/types/plugin.ts#L1676-L1683) - `registerUsage`, the call `registerGroups` copies"
  - "[code://packages/sdk/src/sessions/sessions.ts#L62](../../../../packages/sdk/src/sessions/sessions.ts#L62) - `memorySessions`, the memory default a port ships"
  - "[code://packages/bot/src/chat.ts#L576](../../../../packages/bot/src/chat.ts#L576) - `botChatAgent`, a no-model agent whose session parts the group agent copies"
---

## Objective

The host serves a group agent where it has a `groups` store: a session with no model that declares members. A person makes a group with `createSession` and sets its `participants`, and the host writes the people among them into `members`. Each participant who is a person chats in it from any client, and each message is kept with its participant.

## Files

- `CREATE: packages/sdk/src/types/groups.ts` - `GroupStore`, `Group` and `Participant`: a group's title, its participants and its messages.
- `CREATE: packages/sdk/src/groups/participants.ts` - `checkParticipants`, the shape of a list, and `peopleOf`, the `user:` ids it names.
- `CREATE: packages/sdk/src/groups/memory.ts` - `memoryGroups()`, the store a host gets where it names none.
- `CREATE: packages/sdk/src/groups/agent.ts` - the group agent: `members: true`, `title` and `participants` settings, a turn that ends as it begins.
- `UPDATE: packages/sdk/src/types/host.ts:730` - `HostOptions.groups`, the `GroupStore` port, with a TSDoc comment.
- `UPDATE: packages/sdk/src/types/plugin.ts:1676-1683` - `registerGroups(store, when?)`, beside `registerUsage`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts:2338-2342` - fold `registerGroups` with `setPort`.
- `UPDATE: packages/sdk/src/host/actions.ts` - check `participants` as `members` is checked, and refuse a client's `members` on a group.
- `UPDATE: packages/sdk/src/host.ts` - serve the group agent where `options.groups` is set.
- `UPDATE: packages/sdk/src/index.ts` - export `memoryGroups`, the group types and the agent's provider id.
- `CREATE: packages/sdk/test/groups.test.ts` - the cases of a group.

## Steps

1. Write `Participant` as `{ id, speaks?, reads?, name? }`, with the five speaking modes of the plan's *Answers*.
2. Write `GroupStore` from what the agent reads and writes: a group's head, its participants, its turns and its list.
3. Write `memoryGroups()` over a map, as `memorySessions` keeps its rows.
4. Add `groups` to `HostOptions` and `registerGroups` to the plugin host, as `usage` is.
5. Copy the session parts of `botChatAgent` that a group needs: no model, its turns, its state.
6. Declare `members: true`, and offer `title`, fixed at create, and `participants`.
7. Check a `participants` change with the owner check of `members`, and refuse a client's `members` on a group.
8. Keep the participants in the store, and write `members` from their `user:` ids in the same change.
9. Make the person who creates a group its first participant.
10. Keep each message with `TurnOptions.sender` under `ahpd.participant`, never a client's word.
11. Keep a message's `ahpd.replyTo`, and end each turn as it begins.
12. List, find and read back each group from the store, so a restart opens it again.
13. Serve the agent only where a host has `options.groups`, under one provider id.

## Validation

- `packages/sdk/test/groups.test.ts`: a person makes a group with no plugin, adds a participant, and that person writes in it.
- A case checks that removing a person participant removes them from `members`, and they see the group no more.
- A case checks that the store keeps each message's participant, and a participant a client wrote is not kept.
- Security cases: a person who is no participant neither lists nor reads nor writes the group from a client.
- Security cases: the same person reaches nothing of it through `get_session_context` and `send_message`.
- Security cases: a participant cannot change `participants`, and a client cannot set `members` on a group.
- A security case: a `bot:` or a `messaging:` participant gives nobody access.
- A case: a host with no `groups` store serves no group agent.
- A case: a store from `registerGroups` replaces the memory one.
- `node tools/test-run.mjs packages/sdk` passes.
- `users-read-census.test.ts` and `users-gate-tables.test.ts` name each new read of `options.users` and each new method.

## Resume

- **Built on 2026-12-06.** `groupAgent` in `packages/sdk/src/groups/agent.ts` serves `group` where `HostOptions.groups` is set, and an agent of that id beside it is refused.
- `GroupStore` keeps a group's head, participants and turns, and `memoryGroups()` keeps them in memory. `registerGroups` takes the port, which a refold may not move.
- `createGroups` in `packages/sdk/src/host/groups.ts` is the one writer of a group's participants and its `members`, and says both in one `session/configChanged`.
- The action gate checks `participants` as it checks `members`, refuses a client's `members` on a group, and takes `participants` in an action of its own.
- `createSession` puts its maker first among the participants, and writes `members` from the people.
- A tool call with no turn behind it is a call nobody is behind, which `mayOpen` lets through. The security case sends a turn of the person first.
