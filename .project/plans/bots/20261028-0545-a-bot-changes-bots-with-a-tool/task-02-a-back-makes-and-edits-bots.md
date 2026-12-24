---
title: A Back makes and edits bots with two tools
status: done
depends:
  - task-01-the-host-reads-an-owners-grants.md
layer: "packages/bot"
refs:
  - "[code://packages/bot/src/post.ts#L44-L97](../../../../packages/bot/src/post.ts#L44-L97) - `post_message`, the opt-in host tool the two tools copy"
  - "[code://packages/bot/src/provider.ts#L749-L909](../../../../packages/bot/src/provider.ts#L749-L909) - `write`, which the tools call as the owner"
  - "[code://packages/bot/src/provider.ts#L371-L381](../../../../packages/bot/src/provider.ts#L371-L381) - `mayWrite`, asked of the person talking too"
  - "[code://packages/bot/src/wake.ts#L518-L524](../../../../packages/bot/src/wake.ts#L518-L524) - the Back's `tools`, where the two names join"
  - "[code://packages/bot/src/plugin.ts#L830](../../../../packages/bot/src/plugin.ts#L830) - where the plugin registers its host tools"
  - "[code://packages/sdk/src/types/host.ts#L1933-L2015](../../../../packages/sdk/src/types/host.ts#L1933-L2015) - `ToolCall`: `session`, where the talk is read from"
---

## Objective

A Back calls `bot_create` to make a bot and `bot_update` to edit one, itself or another. A call runs only where both the bot's owner and the person talking may make that write, and it writes as the owner.

## Files

- `CREATE: packages/bot/src/bottools.ts` - `botCreate` and `botUpdate`, their inputs and their checks.
- `UPDATE: packages/bot/src/provider.ts:371-381` - export `mayWrite`, so the tools ask it of the person talking.
- `UPDATE: packages/bot/src/wake.ts:518-524` - add `bot_create` and `bot_update` to the Back's `tools`.
- `UPDATE: packages/bot/src/plugin.ts:830` - register both tools beside `post_message`.
- `CREATE: packages/bot/test/bot-tools.test.ts` - the cases of the two tools.

## Steps

1. Find the calling chat's bot from `at.session` and `at.chat`, as `post_message` finds its Front.
2. Refuse a call that is not in a Back with a sentence, before any check.
3. Read the talker as the owner of the talk's session with `host.sessionOwner`, and refuse a session with no owner.
4. Read the owner's grants with `host.ownerGrants`, and refuse an owner it cannot answer with a sentence.
5. Read the talker's grants with `host.ownerGrants`, and check `bot:put` for both, and `mayWrite` for an edit.
6. Check the talker's `computer:write` when the input names a `computer`.
7. Call the provider's `write` with the owner as writer and the owner's grants as reader.
8. Give `bot_create` the make inputs and `createOnly`, and `bot_update` a slug, the fields and `ifMatch`.
9. Mark both tools `optIn: true`, and leave `confirm` unset so the backend's policy asks.
10. Answer each refusal as text for the model, as `post_message` does, and never throw.

## Validation

- `packages/bot/test/bot-tools.test.ts`: the owner talks and makes a bot.
- A case: the tool refuses a `bot:chat` holder without `bot:put`.
- Cases: the tool refuses an edit the owner may not make, and one the talker may not make.
- A case: the tool refuses a bot with a `team:` owner.
- Cases: a call outside a Back; a call with nobody behind it; a `computer` without `computer:write`.
- A case checks that a session that names neither tool is not offered them.
- `node tools/test-run.mjs packages/bot` passes.

## Resume

Done on 2026-12-05.

- The bot of a call is the bot its session is a talk with, from the new `Wake.botOf`. A person who uses a Back directly is in that same talk, so nothing changes for them.
- The talker is the owner of the talk's session, read with `host.sessionOwner` and `host.ownerGrants`, as Softov chose on 2026-12-05.
- A refusal is a sentence for the model, and a refusal of the provider's `write` is its own sentence after `Not written:`.
- `packages/bot/package.json` names both tools in `contracts.tools`, and `bot-wake.test.ts` checks the Back's `tools`.
- A Back started before this change does not name the tools, so it is not offered them until a new Back starts.
