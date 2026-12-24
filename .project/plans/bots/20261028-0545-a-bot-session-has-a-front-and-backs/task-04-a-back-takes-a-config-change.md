---
title: A Back takes a config change
status: done
depends: []
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/host/chatactions.ts#L573-L582](../../../../packages/sdk/src/host/chatactions.ts#L573-L582) - the refusal of `chat/configChanged` on a worker and on a `tool`-origin chat"
  - "[code://packages/sdk/src/host/chatactions.ts#L770-L799](../../../../packages/sdk/src/host/chatactions.ts#L770-L799) - a chat's own config change, checked against the schema of the agent that serves the chat"
  - "[code://packages/sdk/src/host/catalogue.ts#L589](../../../../packages/sdk/src/host/catalogue.ts#L589) - the chat summary's filter of `tool`-origin chats"
  - "[code://packages/sdk/src/host/sandbox.ts#L292-L296](../../../../packages/sdk/src/host/sandbox.ts#L292-L296) - the sandbox floor's skip of `tool`-origin chats"
  - "[code://packages/sdk/src/host/tooling.ts#L2405-L2416](../../../../packages/sdk/src/host/tooling.ts#L2405-L2416) - `startChat` for a plugin, which knows the plugin that asked"
  - "[code://packages/sdk/src/host/actions.ts#L216](../../../../packages/sdk/src/host/actions.ts#L216) - the gate on an action in a session: its owner, or a holder of `session:others`"
---

## Objective

A chat that a plugin started with `startChat`, such as a bot's Back, takes `chat/configChanged`. It takes it from its session's owner, anyone the gate already allows, and the plugin. The session's chat summary lists it, and the sandbox floor reaches it.

## Files

- `UPDATE: packages/sdk/src/host/chatactions.ts:573-582` - refuse a config change on a worker and on a harness's subagent chat only.
- `UPDATE: packages/sdk/src/host/tooling.ts:2405-2416` - keep with the chat that a plugin started it, so a restart still knows.
- `UPDATE: packages/sdk/src/host/catalogue.ts:589` - keep a chat a plugin started in the chat summary.
- `UPDATE: packages/sdk/src/host/sandbox.ts:292-296` - apply the floor to a chat a plugin started.
- `CREATE: packages/sdk/test/plugin-chat-config.test.ts` - the cases of a Back's config change.

## Steps

1. Read what `startChat` keeps of the asking plugin, and keep a mark on the chat's record where it keeps none.
2. Let `chat/configChanged` through for a chat with that mark, to the handling at lines 770-799.
3. Keep the refusal for a worker chat and for every other `tool`-origin chat.
4. Leave the gate as it is: the session's owner, a holder of `session:others`, and the plugin's own connection.
5. List a marked chat in the chat summary, with its `origin`.
6. Let the sandbox floor write `on` to a marked chat that set `off`, as it does for any chat.
7. Leave the archive refusal for a `tool`-origin chat as it is.

## Validation

- `packages/sdk/test/plugin-chat-config.test.ts`: the session's owner sets a Back's model and `permissionMode`, and the Back's agent takes both.
- Cases: the plugin sets them on its own connection, and the gate refuses a person it refuses today.
- Cases: a worker chat still refuses a change.
- Cases: the handler refuses a value the Back's agent does not offer, in its own words.
- Cases: the chat summary lists the Back; the sandbox floor turns a Back's `off` to `on`.
- `node tools/test-run.mjs packages/sdk` passes, and `pnpm exec tsc -p tsconfig.json --noEmit` passes.

## Resume

Built on 2026-12-05: `ctx.pluginChats` names the plugin of each chat a plugin started, and `StoredChat.plugin` keeps it for a restart.
The refusal, the chat summary and the sandbox floor read it, and the archive refusal is as it was.
A worker case is in `packages/sdk/test/subagent-chat.test.ts`, and the other cases are in `packages/sdk/test/plugin-chat-config.test.ts`.
The sandbox floor still skips every chat on another backend than its session's.
So it reaches a Back only where the Back runs on its session's backend.
A Back started before this change has no mark, so it refuses a config change until the bot starts a new Back.
