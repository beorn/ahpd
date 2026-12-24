---
title: A bot changes bots with a tool - implemented
date: 2026-12-11
refs:
  - git://97691afd5 - the merge of #687
  - "[code://packages/bot/src/bottools.ts](../../../../packages/bot/src/bottools.ts) - `bot_create` and `bot_update`, their checks and their host log line"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts) - `ownerGrantsOf`, which answers a plugin what an owner may do"
---

A bot's Back can now make a bot with `bot_create` and edit one with `bot_update`. Each call is checked twice. The bot's owner must hold the grant, which the host now reads out to a plugin. The person who talks to the bot must hold it too. Each call writes one `access` line to the host log that names the bot, its owner and the talker.

## What was built

- [`code://packages/sdk/src/types/plugin.ts#L1024-L1040`](../../../../packages/sdk/src/types/plugin.ts#L1024-L1040) - `OwnerGrants`, the id, roles, memberships and `can` of an owner, with no token, key scope or folder.
- [`code://packages/sdk/src/types/plugin.ts#L1265`](../../../../packages/sdk/src/types/plugin.ts#L1265) - the optional `PluginHost.ownerGrants`.
- [`code://packages/sdk/src/plugins/plugins.ts#L1509-L1530`](../../../../packages/sdk/src/plugins/plugins.ts#L1509-L1530) - `ownerGrantsOf`: `'host'` on a host with no users and for a `root:` owner, nothing for a person whose standing is gone.
- [`code://packages/server/src/plugins.ts#L2019-L2023`](../../../../packages/server/src/plugins.ts#L2019-L2023) - the daemon hands each plugin host the host's `actingFor` as `owners`.
- [`code://packages/bot/src/bottools.ts#L177-L192`](../../../../packages/bot/src/bottools.ts#L177-L192) - `answer`, which writes the `access allow` or `access deny` line for every call.
- [`code://packages/bot/src/bottools.ts#L195-L265`](../../../../packages/bot/src/bottools.ts#L195-L265) - `botCreate` and `botUpdate`, which write through the provider's `write` with the owner as the reader.
- [`code://packages/bot/src/plugin.ts#L1028-L1030`](../../../../packages/bot/src/plugin.ts#L1028-L1030) - the plugin registers both tools.
- `docs/plugins/BOTS.md`, `docs/plugins/PLUGINS.md`, `.project/specs/bots.md` and `docs/updates/v0_17.md` - the tools, `ownerGrants`, the scenario and the release notes.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #687, merged 2026-12-05; all 18 CI checks passed.
- `packages/bot/test/bot-tools.test.ts`, 19 cases: both tools, the owner's and the talker's checks, the provider's refusal, the log line, and the later `group_create` and `tools` cases.
- `packages/sdk/test/plugin-owner-grants.test.ts`, 8 cases: a host with no users, `root:`, a person, a person without standing, and the frozen copy.
- `packages/server/test/plugin-owner-grants.test.ts`, 2 cases, with its fixture plugin: the daemon's wiring of `owners`.

## Departures from the plan

- `Host` gained `actingFor`, because the host had no way to hand the daemon its owners reader. `run.ts` binds it once `createHost` returns.
- The talker is the owner of the talk's session, read with `sessionOwner` and `ownerGrants`, as Softov chose on 2026-12-05.
- Task 02 named both tools in every new Back's `tools`. [The private session plan](../20261205-0226-a-bots-private-session-takes-its-wakes/plan.md) task 09 changed that. A Back is offered only the tools its bot names in `tools`, none by default. `bot_update` takes no `tools`.

## Left for later

- none
