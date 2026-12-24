---
title: A bot makes a group
status: done
depends:
  - task-02-a-group-chat-is-a-session.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/bottools.ts](../../../../packages/bot/src/bottools.ts) - `actingOf` and `answer`, the owner-and-talker check and its log line, and `bot_create`, the opt-in tool `group_create` copies"
  - "[code://packages/bot/src/plugin.ts#L909](../../../../packages/bot/src/plugin.ts#L909) - where the plugin registers the bot tools"
  - "[code://packages/bot/src/private.ts](../../../../packages/bot/src/private.ts) - the private session's `createSession`, with `ahpd.actsFor`, which a group made for the owner copies"
---

## Objective

A Back calls `group_create` to make a group chat of the host's group agent. The call runs only where both the bot's owner and the person talking may create a session. The group acts for the owner, with the bot as a participant.

## Files

- `UPDATE: packages/bot/src/bottools.ts` - `groupCreate`, with the owner-and-talker check of `actingOf`.
- `UPDATE: packages/bot/src/plugin.ts:909` - register `group_create` beside the bot tools, and make the group on the plugin's connection.
- `UPDATE: packages/bot/src/wake.ts` - name `group_create` in a Back's tools where the bot's `tools` names it.
- `UPDATE: packages/bot/test/bot-tools.test.ts` - the cases of `group_create`.

## Steps

1. Reuse `actingOf` for the owner's and the talker's grants.
2. Ask both for `session:create`, and refuse with a sentence where either lacks it.
3. Make the group on the plugin's connection with `ahpd.actsFor` naming the bot's owner.
4. Take a title and the first people as inputs, and name `bot:<slug>` among the `participants`.
5. Mark the tool `optIn: true`, and name it in a Back's `tools` only where the bot's `tools` names it.
6. Write the call's log line through `answer`, as the bot tools do.

## Validation

- `packages/bot/test/bot-tools.test.ts`: a Back makes a group that acts for its owner, with itself as a participant.
- Cases: the tool refuses a talker without `session:create`, and an owner without it.
- A security case checks that a session that names no `group_create` is not offered it.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

- **Built on 2026-12-06.** `groupCreate` in `bottools.ts` checks the bot's owner and the talker with `actingOf`, each for `session:create`, and writes its line through `answer`.
- The plugin makes the group on its own connection, with `ahpd.actsFor` naming the bot's owner.
- So the host writes the owner in first, and the bot after.
- `wake.ts` needed no change: a Back is offered each opt-in tool its bot's `tools` names. The manifest names `group_create` among the plugin's tools.
- The host brings a group up as it is made. A group no message reached is listed to its people, and outlives the grace of an unused session.
