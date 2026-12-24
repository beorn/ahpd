---
title: A change by a bot is logged
status: done
depends:
  - task-02-a-back-makes-and-edits-bots.md
layer: "packages/bot"
refs:
  - "[code://packages/sdk/src/host/accesslines.ts#L154-L266](../../../../packages/sdk/src/host/accesslines.ts#L154-L266) - `ActorKind`, `actorOf` and `accessLine`, the host log's one form"
  - "[code://packages/sdk/src/host/spawn.ts#L807-L816](../../../../packages/sdk/src/host/spawn.ts#L807-L816) - a refusal written with `accessLine`, the pattern to copy"
  - "[code://packages/sdk/src/types/plugin.ts#L835-L836](../../../../packages/sdk/src/types/plugin.ts#L835-L836) - the plugin's `log`, which `accessLine` writes to"
---

## Objective

Each call of `bot_create` or `bot_update` writes one host log line. It names the bot as the actor, the owner it acted for, the person talking, the bot it changed and whether the write was allowed.

## Files

- `UPDATE: packages/bot/src/bottools.ts` - one `accessLine` for each call, allowed or refused.
- `UPDATE: packages/bot/test/bot-tools.test.ts` - the line of an allowed call and of a refused one.

## Steps

1. Build the actor with `actorOf('bot:<slug>', { kind: 'agent-instance' })`.
2. Write `accessLine(host.log, decision, actor, fields)` after each check answers.
3. Put `owner`, `talker`, `action` and `resource` in the fields, with `bot://<slug>` as the resource.
4. Write `deny` with the refusal's reason, and `allow` after the provider's `write` returns.

## Validation

- `packages/bot/test/bot-tools.test.ts`: an allowed make writes one `allow` line with the four fields.
- A refused edit writes one `deny` line with its reason.
- `parseAccessLine` reads each line back.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

Done on 2026-12-05.

- The line goes to the plugin's `host.log`, which the daemon writes to its own log with no prefix, so `parseAccessLine` reads it.
- The fields are `action`, `resource`, `owner`, `talker`, `session` and, on a refusal, `reason`.
- A call that is no talk with a bot has no bot to name, so its line names the actor `nobody`.
- A missing slug and a missing bot are refusals too, so every call is one line.
