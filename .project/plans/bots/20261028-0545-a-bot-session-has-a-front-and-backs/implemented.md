---
title: A Back's permission mode comes from the bot - implemented
date: 2026-12-11
refs:
  - git://46a82aafd - the merge of #689
  - "[code://packages/bot/src/wake.ts](../../../../packages/bot/src/wake.ts) - `modeNamed`, `modeChanged` and the Back's start with its mode"
  - "[code://packages/sdk/src/host/chatactions.ts](../../../../packages/sdk/src/host/chatactions.ts) - a chat a plugin started takes `chat/configChanged`"
---

A bot now names the permission mode its Backs run in, with `permissionMode` on its record or the plugin option of that name. A Back starts in that mode, and a mode edit on the bot reaches a running Back at its next message. A person and the plugin may now change the config of a chat a plugin started. So a Back's model and mode are set as any chat's are.

## What was built

- [`code://packages/bot/src/record.ts#L101-L105`](../../../../packages/bot/src/record.ts#L101-L105) - `permissionMode` on the record, a string with no `enum`, where a blank value clears it.
- [`code://packages/bot/src/plugin.ts#L506-L509`](../../../../packages/bot/src/plugin.ts#L506-L509) - the plugin option `permissionMode`, with no default, and a problem line for a value that is no mode's name.
- [`code://packages/bot/src/wake.ts#L535-L558`](../../../../packages/bot/src/wake.ts#L535-L558) - `modeNamed`, the bot's mode or the option's, and `modeChanged`, which sends `chat/configChanged` only when the bot's mode changed.
- [`code://packages/bot/src/wake.ts#L600-L622`](../../../../packages/bot/src/wake.ts#L600-L622) - a Back starts with `config: { permissionMode }`, and starts on its agent's own mode where the host refuses it.
- [`code://packages/sdk/src/host/chatactions.ts#L583`](../../../../packages/sdk/src/host/chatactions.ts#L583) - `chat/configChanged` passes for a chat in `pluginChats` and stays refused for a worker and any other `tool`-origin chat.
- [`code://packages/sdk/src/host/tooling.ts#L2498`](../../../../packages/sdk/src/host/tooling.ts#L2498) - `startChat` marks the chat with the plugin that asked, kept on the chat's record as `plugin` ([`types/sessions.ts#L250`](../../../../packages/sdk/src/types/sessions.ts#L250)).
- [`code://packages/sdk/src/host/catalogue.ts#L591`](../../../../packages/sdk/src/host/catalogue.ts#L591) and [`sandbox.ts#L338`](../../../../packages/sdk/src/host/sandbox.ts#L338) - a marked chat is listed in its session's summary, and the sandbox floor applies to it.
- [`code://packages/agent-claude/src/claude.ts#L385`](../../../../packages/agent-claude/src/claude.ts#L385) - Claude's `permissionMode` is `chatMutable`, as VS Code's is.
- `docs/plugins/BOTS.md`, `docs/sdk/SESSIONS.md`, `.project/specs/bots.md` and `docs/updates/v0_17.md` - the order of the mode, the refusal, the edit and the release notes.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #689, merged 2026-12-05; all 18 CI checks passed.
- `packages/sdk/test/plugin-chat-config.test.ts`, 7 cases: a config change on a chat a plugin started, by its owner and by the plugin, and the refusals that stay.
- `packages/bot/test/bot-wake.test.ts`, 46 cases, among them the Back's start mode, the fallback on a refused mode, and a mode edit that reaches a running Back.
- `packages/bot/test/bot-record.test.ts`, 16 cases, among them `permissionMode` read, cleared and refused.
- `packages/agent-claude/test/agent-claude-chat-mode.test.ts`, 1 case: Claude's mode is a chat's own.

## Departures from the plan

- Task 02 step 2 gave `auto` to a Back nobody watches. Softov replaced that on 2026-12-05. A Back with no mode named keeps its agent's default. In a private session the bot's owner answers its questions. [The private session plan](../20261205-0226-a-bots-private-session-takes-its-wakes/plan.md) task 08 built it, so the checklist line on `auto` no longer holds.

## Left for later

- none
