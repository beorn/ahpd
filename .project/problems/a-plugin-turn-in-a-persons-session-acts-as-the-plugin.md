---
title: A plugin's turn in a person's session is checked as the plugin
status: mitigated
date: 2026-12-23
severity: major
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L2237-L2259](../../packages/sdk/src/host/tooling.ts#L2237-L2259) - `personOf`, which answers the sender `plugin:<name>`"
  - "[code://packages/sdk/src/host/tooling.ts#L2141-L2152](../../packages/sdk/src/host/tooling.ts#L2141-L2152) - `seatShut`, which holds only a session that names its participant"
  - "[code://packages/sdk/src/host/lifecycle.ts#L2931-L2932](../../packages/sdk/src/host/lifecycle.ts#L2931-L2932) - `forOwner`, which checks the same turn's policy as the owner"
  - https://github.com/ahpio/ahpd/issues/780 - one owner's bots were one person to the session tools
---

## Symptom

A bot in a person's talk is refused by its plugin's grants, not its owner's.
Before the read fix, Ember was told `plugin:bot may not messaging-media:get here` for a WhatsApp audio.

## Cause

The bot plugin sends the Back turn of a talk as `plugin:bot`.
A talk acts for nobody, so `personOf` answers the sender.
The policy check of the same turn answers the owner (`forOwner`), and the tool checks do not.

## Impact

- Reads: fixed by [the read plan](../plans/bots/20261223-0427-a-bot-reads-media-in-a-talk/plan.md).
- `may`, `mayOpen`, `sessions`, `agents` and `teams` still answer the plugin's grants.
- A bot plugin with no `grants` entry opens, writes and starts nothing from a talk.

## Workaround

None for the checks other than reads.

## Fix

The options, none chosen yet:

| Option | What newly passes | Cost |
| --- | --- | --- |
| A: `personOf` answers the owner, as `forOwner` does | Everything the owner may do, from every talk of every user, with no seat limit; the #780 exposure in talks | One function |
| A with a seat: a talk names the participant `bot:<slug>`, so `seatShut` holds it | What the owner may do, limited to the bot's `reaches` | A plan in the bots domain |
| D: `messaging-media` asks the media's conversation in `authorize` | Only the media of a conversation the reader may see | A map from media to conversation in `@ahpd/messaging` |
| Keep it | Nothing more | None |
