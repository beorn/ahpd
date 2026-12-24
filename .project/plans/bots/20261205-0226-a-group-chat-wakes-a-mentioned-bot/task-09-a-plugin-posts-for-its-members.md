---
title: A plugin reads and posts for its participants
status: done
depends:
  - task-02-a-group-chat-is-a-session.md
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/types/plugin.ts#L1360](../../../../packages/sdk/src/types/plugin.ts#L1360) - `sessionOwner`, beside which the group calls go"
  - "[code://packages/sdk/src/types/events.ts#L219-L229](../../../../packages/sdk/src/types/events.ts#L219-L229) - `MessageEvent`, what a plugin hears of each message"
---

## Objective

A plugin reads a group's participants and last messages for a participant of its own kind. It posts as one, and sets `reads` and `speaks` of one. Its own kind is `<plugin>:<id>`, the plugin's name before the colon. The host refuses each call for a group with no participant of that kind, and tells a plugin when a group's participants change.

## Files

- `UPDATE: packages/sdk/src/types/plugin.ts:1360` - `groupParticipants`, `groupMessages`, `groupPost`, `groupSetParticipant` and `groupsWith`, with TSDoc comments.
- `UPDATE: packages/sdk/src/types/events.ts:219-229` - `participants_changed`, with the group and its participants.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - the five calls, each checked against the plugin's name.
- `UPDATE: packages/sdk/src/groups/agent.ts` - a post: a turn of the participant's own, kept and said as any message.
- `CREATE: packages/sdk/test/plugin-groups.test.ts` - the cases of a plugin's group calls.

## Steps

1. Answer `groupParticipants` with the group's entries, or nothing for a session that is no group.
2. Answer nothing, and refuse `groupMessages` and `groupPost`, for a group with no participant of the plugin's own kind.
3. Refuse a `groupPost` as anything but a participant of the plugin's own kind.
4. Post as a turn of the participant's own: an agent message, the text as its answer, `ahpd.participant` and `ahpd.replyTo`.
5. Fire `message` for a post too, so another plugin hears it.
6. Let `groupSetParticipant` change only `reads` and `speaks`, and only on an entry of the plugin's own kind.
7. Answer `groupsWith(id)` with the groups whose participants name that id, for the plugin's own kind alone.
8. Fire `participants_changed` each time a group's participants change.

## Validation

- `packages/sdk/test/plugin-groups.test.ts`: the plugin `bot` posts as `bot:ello` into a group whose list names it.
- A security case: the host refuses a post as `bot:ello` where the list does not name it.
- A security case: the host refuses a post as `user:luiz` or as `other:x`.
- A security case: a plugin reads no messages of a group with no participant of its kind.
- A security case: `groupSetParticipant` refuses another kind's entry, and any field but `reads` and `speaks`.
- A case checks that the store keeps a post with its participant, and reads it back after a restart.
- A case: the owner adds `bot:ello`, and the plugin hears `participants_changed`.
- `node tools/test-run.mjs packages/sdk` passes.

## Resume

- **Built on 2026-12-06.** `PluginHost` has `groupParticipants`, `groupMessages`, `groupPost`, `groupSetParticipant` and `groupsWith`, each checked against the plugin's own kind in `plugins.ts`.
- The host fills `PluginStarts.groups` with the calls of `host/groups.ts`, which hold no check of kind.
- Departed from step 5: the host fires `group_message` for each message a group keeps, a person's and a post, and not `message` for a post. It carries the participant and the reply link, which `message` does not.
- `participants_changed` fires when a group is made and when its participants change.
- A post opens the group where the host does not hold it.
