---
title: A session speaks for a participant
status: done
depends:
  - task-02-a-group-chat-is-a-session.md
layer: "packages/sdk, packages/bot"
refs:
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1511](../../../../packages/sdk/src/host/sessionmethods.ts#L1511) - `ahpd.actsFor`, the shape `ahpd.participant` copies"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L182](../../../../packages/sdk/src/host/sessionmethods.ts#L182) - a session made from another keeps what it acts for"
  - "[code://packages/sdk/src/types/sessions.ts#L449](../../../../packages/sdk/src/types/sessions.ts#L449) - `actsFor` on the session store, beside which `participant` goes"
  - "[code://packages/sdk/src/host/tooling.ts#L2811](../../../../packages/sdk/src/host/tooling.ts#L2811) - `ToolCall.mayOpen`, which refuses the read"
  - "[code://packages/bot/src/plugin.ts](../../../../packages/bot/src/plugin.ts) - the private session's `createSession`, which names its bot"
---

## Objective

A plugin's own connection names the participant a session speaks for, under `_meta['ahpd.participant']`, as it names `ahpd.actsFor`. The session reads a group only where that participant is in it with `reads` on, whatever its owner may read. The bot plugin names `bot:<slug>` on each private session.

## Files

- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1511` - read `ahpd.participant` from a plugin's `createSession`, and refuse a client's or another kind's.
- `UPDATE: packages/sdk/src/types/sessions.ts:449` - `participant` and `setParticipant` on the session store.
- `UPDATE: packages/sdk/src/sessions/sessions.ts` - keep the participant in the session's row, as `actsFor` is kept.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:182` - a session made from another keeps its participant.
- `UPDATE: packages/sdk/src/host/tooling.ts:2811` - `mayOpen` opens the calling session only the groups its participant is in with `reads` on.
- `UPDATE: packages/bot/src/plugin.ts` - name `bot:<slug>` on the private session's `createSession`.
- `CREATE: packages/sdk/test/session-participant.test.ts` - the cases of a session's participant.
- `UPDATE: packages/bot/test/bot-private.test.ts` - the private session names its bot.

## Steps

1. Take `ahpd.participant` only from a plugin's own connection, and only as `<plugin>:<id>` of that plugin.
2. Refuse it from any other connection, in the words that refuse `ahpd.actsFor`.
3. Keep it with the session, so a restart keeps it.
4. Copy it to each session that this one makes, beside `actsFor`.
5. Refuse a group in `mayOpen` unless the calling session's participant is in it with `reads` on.
6. Name `bot:<slug>` on each private session the bot plugin makes.

## Validation

- `packages/sdk/test/session-participant.test.ts`: a plugin's session names its participant, and a restart keeps it.
- Security cases: the host refuses it from a client's connection, and from a plugin that names another kind.
- A security case: a session whose participant has `reads` off reads the group with neither `get_session_context` nor `list_sessions`.
- A case: the same session reads the group where `reads` is on.
- A security case: the session reads no group that its owner is in and its participant is not.
- A security case: `list_sessions` shows that session no such group.
- A security case: the host refuses the same group to a session that this one made.
- `packages/bot/test/bot-private.test.ts`: the private session speaks for `bot:<slug>`.
- `node tools/test-run.mjs packages/sdk` and `packages/bot` pass.
- `users-gate-tables.test.ts` names each method this task adds.

## Resume

- **Built on 2026-12-06.** `createSession` takes `ahpd.participant` from a plugin's own connection, as `<plugin>:<id>` of that plugin, and refuses it from any other.
- The session store keeps it in the session's row as `participant`, beside `actsFor`, so a restart keeps it.
- A chat moved into a session of its own, and a session `create_session` makes, keep it.
- `ToolCall.mayOpen` asks `shutTo` of `host/groups.ts` first, which reads the group's entry for that participant from the open group, else from the session's config.
- The bot plugin names `bot:<slug>` on each private session.
- **Changed on 2026-12-06,** after Softov chose "Only its own groups".
- `shutTo` shuts every group the participant is not in with `reads` on, and a group whose list the host cannot read.
- `list_sessions` filters its rows with `mayOpen`, and each session tool asks it since #695, so the one check covers listing and reading.
