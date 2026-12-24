---
title: The host holds a session to its folder
status: done
depends:
  - task-01-a-manager-template-marks-the-bot.md
layer: "packages/sdk, packages/bot"
refs:
  - "[code://packages/sdk/src/types/agent.ts#L279-L295](../../../../packages/sdk/src/types/agent.ts#L279-L295) - `SessionPlace`, which gains the limit"
  - "[code://packages/sdk/src/types/agent.ts#L440-L449](../../../../packages/sdk/src/types/agent.ts#L440-L449) - `Start.alwaysAsks`, the hook the new one copies"
  - "[code://packages/sdk/src/host/spawn.ts#L807-L816](../../../../packages/sdk/src/host/spawn.ts#L807-L816) - the host's refusal before a person is asked"
  - "[code://packages/sdk/src/host/permissions.ts#L373-L390](../../../../packages/sdk/src/host/permissions.ts#L373-L390) - `isDeniedByPermissions`, beside which the limit is read"
  - "[code://packages/bot/src/chat.ts#L1422-L1436](../../../../packages/bot/src/chat.ts#L1422-L1436) - `placeSession`"
---

## Objective

A session placed with a folder limit refuses, in every chat, a write whose real path is outside that folder. The host refuses it before a person is asked, and each backend can ask the same check through `Start`.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts:279-295` - `SessionPlace.writesOnlyIn`, a folder, with a TSDoc comment.
- `UPDATE: packages/sdk/src/types/agent.ts:440-449` - `Start.refusesWrite?(path)`, which answers the refusal's sentence or nothing.
- `UPDATE: packages/sdk/src/host/spawn.ts:807-816` - refuse a write outside the limit with `host_policy`, as a deny rule is refused.
- `UPDATE: packages/sdk/src/host/lifecycle.ts` - keep the limit with the session, so a restart and each chat keep it.
- `UPDATE: packages/bot/src/chat.ts:1422-1436` - answer `writesOnlyIn` with the bot's folder for a `folderOnly` bot.
- `CREATE: packages/sdk/test/session-folder-limit.test.ts` - the cases of the limit.

## Steps

1. Add `writesOnlyIn` to `SessionPlace`, and keep it with the session beside the rest of the place.
2. Resolve each path through links and `..`, as `fileAccess` does, before the comparison.
3. Build `Start.refusesWrite` from the kept limit for every chat of the session.
4. Refuse a write request outside the limit in `spawn.ts` beside `isDeniedByPermissions`, with `rule: 'folder'`.
5. Leave a read alone, wherever it points.
6. Answer the limit from `placeSession` for a `folderOnly` bot, in a talk and in the private session.

## Validation

- `packages/sdk/test/session-folder-limit.test.ts`: a write inside passes, and the host refuses a write outside with `host_policy`.
- Cases: the host refuses a link out of the folder, and a read outside passes.
- Cases: the limit holds in a second chat of the session, and after a restart.
- `packages/bot/test/bot-chat.test.ts`: `placeSession` answers the limit for a `folderOnly` bot, and none for another bot.
- `node tools/test-run.mjs packages/sdk` and `packages/bot` pass.

## Resume

Done on 2026-12-05.

- `packages/sdk/src/host/folderlimit.ts` holds the one check, `outsideFolder`, with `refusesWriteIn` and the refusal's sentence. It reads a `file://` URI or a path, a relative one from the folder, through `realPathOf`.
- The session store keeps `writesOnlyIn` beside `trustedFolder`, in memory and in the file store, so a restart reads it back.
- `createSession` keeps the place's `writesOnlyIn` with no grant, since a limit only takes away.
- `spawn.ts` hands `Start.refusesWrite` to each chat's start, and refuses a write request outside with `host_policy` and `rule: 'folder'`, whatever `managedRules` says.
- The private session of the other bots plan is a `bot-chat` session made with `createSession`, so `placeSession` reaches it with no change here.
- `bot-chat.test.ts` checks the kept limit of a `folderOnly` bot's talk, and none for another bot.
- A `session/fork` copy does not keep the limit, as it does not keep `trustedFolder`.
