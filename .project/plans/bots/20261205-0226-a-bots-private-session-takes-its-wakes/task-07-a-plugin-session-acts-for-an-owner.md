---
title: A plugin's session acts for an owner it names
status: done
depends: []
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/host/owners.ts#L112-L116](../../../../packages/sdk/src/host/owners.ts#L112-L116) - `actingFor`, which answers the host for a `plugin:` owner"
  - "[code://.project/plans/bots/20261028-0545-a-bot-changes-bots-with-a-tool/task-01-the-host-reads-an-owners-grants.md](../20261028-0545-a-bot-changes-bots-with-a-tool/task-01-the-host-reads-an-owners-grants.md) - `host.ownerGrants`, built on the same resolution of an owner"
  - "[code://packages/webhook/src/plugin.ts#L235-L290](../../../../packages/webhook/src/plugin.ts#L235-L290) - a plugin's `createSession` on its own connection"
  - "[code://packages/sdk/src/types/host.ts#L1959-L1987](../../../../packages/sdk/src/types/host.ts#L1959-L1987) - `ToolCall.person` and `ToolCall.may`, which answer for whom a turn acts"
---

## Objective

A plugin that creates a session on its own connection may name an owner the session acts for. Every turn of that session is then checked as that owner, as `host.ownerGrants` resolves them, and never as the host.

## Files

- `UPDATE: packages/sdk/src/host/owners.ts:112-116` - `actingFor` answers the named owner for a plugin's session that names one.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts` - take the named owner on a plugin's `createSession`, and keep it with the session.
- `UPDATE: packages/sdk/src/types/plugin.ts` - say in `PluginHost` how a plugin names the owner.
- `CREATE: packages/sdk/test/plugin-session-acts-for.test.ts` - the cases of a plugin's session that names an owner.

## Steps

1. Read how a plugin's `createSession` reaches the host, and where the host writes its `plugin:` owner.
2. Take an optional owner to act for, only from a plugin's own connection.
3. Keep it with the session, so a restart acts for the same owner.
4. Answer it from `actingFor` for that session, with the resolution `ownerGrants` uses.
5. Refuse the create with a sentence where that owner does not resolve.
6. Leave a plugin's session that names no owner as it is today.

## Validation

- `packages/sdk/test/plugin-session-acts-for.test.ts`: a tool call in the session holds the named person's grants and no more.
- Cases: an owner the host cannot resolve refuses the create; a person's connection cannot name an owner.
- Cases: a restart keeps the owner; a plugin's session with no owner still acts as the host.
- `node tools/test-run.mjs packages/sdk` passes, and `pnpm exec tsc -p tsconfig.json --noEmit` passes.

## Resume

- A plugin names the owner under `ACTS_FOR_META` (`ahpd.actsFor`) in the `_meta` of `createSession`. The SDK exports the key.
- The session store keeps it as `actsFor`, beside `trustedFolder`. A chat moved out of the session and a session that `create_session` makes from it keep it too.
- `ctx.actingOwner(uri)` answers it, else the session's owner. A turn the plugin or nobody sent there is checked as that owner.
- That owner answers `personOf`, `personOfCall`, the turn's policy check, folder reach, the model gateway token, the approval rules and connectors.
- `Start.owner` stays the session's own owner, because `talkFor` in the bot plugin tells a plugin's session from a person's talk by it.
- A spawn reads the owner from the users file, so a turn after a restart is checked as that person before the person connects.
- `ctx.ownsOrActsFor` is written for task 08 and used by the two `mayOpen` reads of the host tools.
- A host with no users directory keeps no such owner, as every session there acts as the host.

