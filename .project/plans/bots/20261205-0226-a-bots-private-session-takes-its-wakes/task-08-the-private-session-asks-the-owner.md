---
title: The private session asks the bot's owner
status: done
depends:
  - task-01-each-bot-has-one-private-session.md
  - task-07-a-plugin-session-acts-for-an-owner.md
layer: "packages/bot, packages/sdk, packages/push"
refs:
  - "[code://packages/bot/src/wake.ts#L495-L500](../../../../packages/bot/src/wake.ts#L495-L500) - `modeNamed`, which gives a Back nobody watches `auto`"
  - "[code://packages/bot/src/ask.ts#L5-L30](../../../../packages/bot/src/ask.ts#L5-L30) - a Back's approval is copied into its Front, where the session shows it needs input"
  - "[code://packages/sdk/src/host/routing.ts#L251-L262](../../../../packages/sdk/src/host/routing.ts#L251-L262) - `sessionVisible`, which lists a session to its owner"
  - "[code://packages/push/src/plugin.ts#L259-L270](../../../../packages/push/src/plugin.ts#L259-L270) - `audience`, the devices of the session's owner that hear it needs input"
---

## Objective

A Back of the private session starts in the mode the bot names, else its agent's default, which asks. Its approvals reach the bot's owner, in their session list and on their push devices, and the bot waits.

## Files

- `UPDATE: packages/bot/src/wake.ts:495-500` - drop the `auto` default for a Back nobody watches.
- `UPDATE: packages/sdk/src/host/routing.ts:251-262` - list a plugin's session to the owner it acts for, as to its own owner.
- `UPDATE: packages/push/src/plugin.ts:259-270` - count the owner a session acts for as its owner.
- `UPDATE: packages/sdk/src/types/plugin.ts` - a reader of the owner a session acts for, where push needs one.
- `UPDATE: packages/bot/test/bot-wake.test.ts` - a Back nobody watches starts in its agent's default.
- `CREATE: packages/sdk/test/plugin-session-owner-sees.test.ts` - the bot's owner sees the private session and its needs-input state.
- `UPDATE: packages/push/test/plugin.test.ts` - the bot's owner's device hears the private session.

## Steps

1. Answer `modeNamed` with the bot's mode, else the plugin option, else nothing, whoever watches.
2. Keep the copy of a Back's approval into its Front, so the session's status shows it needs input.
3. List a plugin's session to the owner task 07 lets it act for, in `sessionVisible`.
4. Let that owner answer the approval, as the gate lets a session's owner.
5. Make push's `audience` use that owner where the session acts for one.
6. Let the bot wait on the answer; add no timeout.

## Validation

- `packages/bot/test/bot-wake.test.ts`: a Back nobody watches starts with no mode; a bot that names `auto` starts in `auto`.
- `packages/sdk/test/plugin-session-owner-sees.test.ts`: the bot's owner lists the private session, and sees it needs input.
- A case checks that another person does not list it.
- `packages/push/test/plugin.test.ts`: the owner's device hears `needsInput` for the private session.
- `node tools/test-run.mjs` passes for `packages/bot`, `packages/sdk` and `packages/push`.

## Resume

- Step 1 was built with task 01: `modeNamed` gives no `auto` to a Back nobody watches, and `bot-wake.test.ts` checks both cases.
- `ctx.ownsOrActsFor` answers the session list, the action gate and the command gate.
- So the owner a session acts for lists it, reads it, sends in it and answers its approvals.
- `approvesFor` counts that owner as the session's owner too. A turn the plugin sends gets that owner's approval rules, and a call they do not allow asks them.
- `PluginHost.sessionActsFor` reads the owner a session acts for. Push tells that owner's devices, and the bot tools take that owner as the talker of a private session.
- Another person without `session:others` neither lists the session nor subscribes to it.

