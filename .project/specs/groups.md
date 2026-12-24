---
title: Group chats
status: current
covers:
  - packages/sdk/src/groups/**
  - packages/sdk/src/host/groups.ts
  - packages/sdk/src/types/groups.ts
  - packages/server/src/groupstore.ts
decisions: []
refs:
  - "[code://packages/sdk/src/groups/agent.ts](../../packages/sdk/src/groups/agent.ts) - `groupAgent`, the host's `group` agent"
  - "[code://packages/sdk/src/groups/participants.ts](../../packages/sdk/src/groups/participants.ts) - `checkParticipants` and `peopleOf`, a list's shape and its people"
  - "[code://packages/sdk/src/host/groups.ts](../../packages/sdk/src/host/groups.ts) - `createGroups`, the one writer of a group's participants and its `members`, and `shutTo`"
  - "[code://packages/sdk/src/host/actions.ts](../../packages/sdk/src/host/actions.ts) - the gate on `participants` and `members`"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../packages/sdk/src/plugins/plugins.ts) - a plugin's group calls, checked against its own kind"
  - "[code://packages/server/src/groupstore.ts](../../packages/server/src/groupstore.ts) - `fileGroups`, the daemon's store"
---

A group chat is a session of the host's own `group` agent, with no model.
Its participants are people, bots and a plugin's contacts.
The host serves the agent where it has a group store, `HostOptions.groups`, and the daemon hands it one file for each group under `<configDir>/groups/`.
The people among the participants are the session's `members`, which the host writes, so they see the group and write in it.
A plugin answers for the participants of its own kind, `<plugin>:<id>`, and the bot plugin builds its group chats on that.

## Scenarios

### A group chat

WHEN a person creates a session of the `group` provider with a `title` and `participants`
AND the host has a group store
THEN the store keeps the group's head and participants, with the person first among them
AND the host writes the people among them into the session's `members`
AND brings the session up, so its people list it before anybody writes.
A host with no group store serves no `group` agent, and an agent of that id beside the host's is refused.
The `group` agent is never the default agent of a session that names none, nor the agent a nested session runs on.

### A message in a group chat

WHEN a person who is a member sends a turn in the group's chat
THEN the turn ends as it begins, and the store keeps it with `_meta['ahpd.participant']`, the sender the host recorded
AND keeps `_meta['ahpd.replyTo']` where the message names the turn it replies to
AND the host raises `group_message`.
A participant a client wrote in the message is not kept.

### Participants and members

WHEN the group's owner, the person it acts for, or a holder of `*:*` sends `session/configChanged` with `participants` alone
THEN the store keeps the new list, and the host writes its people into `members` in the same step
AND says both on the session's channel, and raises `participants_changed`.
WHEN anybody else sends it, a member among them
THEN the host refuses it.
WHEN a client sends `members` on a group, at its making or later
THEN the host refuses it, because the participants decide them.
A participant is `{ id, speaks?, reads?, name? }`, and a list of another shape is refused.
A bot or a contact gets no access by being a participant.

### Who reads a group

WHEN a person who is no member asks for a group, from a client or through a host tool
THEN the host refuses it, as for any session that is not theirs.
WHEN a plugin's session speaks for a participant, named under `ahpd.participant`
AND the group names no entry for that participant, or its entry says `reads: false`
THEN `ToolCall.mayOpen` shuts the group to the session and to each session made from it, whatever its owner may open
AND `list_sessions` shows the session no such group.
A participant added with `speaks: observe` reads its group, and no message calls it.

### A plugin's participant posts

WHEN a plugin calls `groupPost` as a participant of its own kind that the group names
THEN the post is a turn of that participant's own, with its text as the answer, kept and raised as `group_message`.
WHEN it posts as a person, as another kind, or as a participant the group does not name
THEN the host refuses it.
A plugin reads a group's participants and messages only where one participant is of its kind.
It changes only `reads` and `speaks` of such an entry.

### The daemon's store

WHEN the daemon starts
THEN it hands the host `fileGroups()`, one JSON-lines file for each group, named by a hash of its id
AND a line that does not parse is a problem line, and the lines around it are kept.
A plugin's `registerGroups(store, 'replace')` takes the store over.
