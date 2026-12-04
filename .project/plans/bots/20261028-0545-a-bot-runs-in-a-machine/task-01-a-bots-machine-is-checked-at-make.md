---
title: A bot's machine is checked when the bot is made
status: done
depends: []
layer: "packages/sdk, packages/computer, packages/bot, packages/server"
refs:
  - "[code://packages/bot/src/provider.ts#L638-L746](../../../../packages/bot/src/provider.ts#L638-L746) - `write`, where the check runs before the record is saved"
  - "[code://packages/sdk/src/types/computers.ts#L303](../../../../packages/sdk/src/types/computers.ts#L303) - `ComputerPort`, which gains `place`"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1781-L1784](../../../../packages/sdk/src/plugins/plugins.ts#L1781-L1784) - `machineNeeds`, the reader `placeMachine` copies"
  - "[code://packages/computer/src/plugin.ts#L2355-L2365](../../../../packages/computer/src/plugin.ts#L2355-L2365) - the sentences a missing or a not disposable profile is refused with"
---

## Objective

A make, or an edit that names another `computer`, checks the value before the record is saved.
The value is `disposable:<profile>` or `computer://<id>`, the maker holds `computer:write`, and the computer plugin answers where the bot's folder is.
A folder that the machine mounts at the same path is made on this host; any other folder is inside the machine.

## Files

- `UPDATE: packages/sdk/src/types/computers.ts` - `MachinePlace`, `MachinePlaceAsked`, and the optional `ComputerPort.place`.
- `UPDATE: packages/sdk/src/types/plugin.ts` - the optional `PluginHost.placeMachine`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - the `computers` reader in `HostRecordingOptions`, and `placeMachine` served from it.
- `UPDATE: packages/sdk/src/machines/computers.ts` - `placeOf`, the one answer for a value, with the refusal for a port that cannot place.
- `UPDATE: packages/sdk/src/index.ts` - export the new types.
- `UPDATE: packages/server/src/plugins.ts:2534` - hand each plugin the folded `computers` port.
- `UPDATE: packages/computer/src/plugin.ts` - `place` on the port: a profile that is disposable, a machine that is there, and whether it mounts the folder.
- `UPDATE: packages/bot/src/record.ts` - `machineFolder` on the record, and `folderHere`.
- `UPDATE: packages/bot/src/provider.ts` - the shape check, the `computer:write` check and the place, at make and at a new `computer`.
- `UPDATE: packages/bot/src/plugin.ts` - hand `placeMachine` to the provider.
- `UPDATE: packages/bot/src/folder.ts` - read the file of a bot whose folder is on this host.
- `UPDATE: packages/bot/src/store.ts` - keep the parts only for a bot whose folder is inside a machine.
- `UPDATE: packages/bot/src/agentswatch.ts` - watch the file of a bot whose folder is on this host.
- `UPDATE: packages/bot/src/wake.ts` - prepare the folder of a bot whose folder is on this host.
- `CREATE: packages/bot/test/bot-machine.test.ts` - the cases of a bot that names a machine.
- `CREATE: packages/computer/test/computer-bot-machine.test.ts` - the cases of `place` with the fake docker.

## Steps

1. Add `MachinePlaceAsked`, `MachinePlace` and the optional `place` to `ComputerPort`, each with a TSDoc comment.
2. Add `placeOf` in `packages/sdk/src/machines/computers.ts`, which refuses a port without `place` with a sentence.
3. Add an optional `computers` reader to `HostRecordingOptions`, and serve `placeMachine` through `placeOf`.
4. Pass `computers: () => reached?.computers` in the daemon's plugin loader.
5. Implement `place` in the computer plugin for `disposable:<profile>` and `computer://<id>`.
6. Answer `mounted` for a local Docker profile with `sessionFolder`.
7. Answer `mounted` for a machine whose bind covers the folder at its own path.
8. Refuse a `computer://` machine that another keeper holds, through the label task 02 adds.
9. Add `machineFolder` to `BotKept`, the read-only field to `FIELDS`, and `folderHere` to `record.ts`.
10. Check the shape of `computer` in `write`, and refuse any other value with -32602.
11. Ask `computer:write` of the reader at a make and at a new `computer`, and refuse with -32009.
12. Ask `placeMachine`, and refuse its sentence with -32602.
13. Use `folderHere` where the plugin asks `bot.computer === undefined` about the folder.

## Validation

- `bot-machine.test.ts`: the host refuses a person without `computer:write` with a sentence, for a `user:` and a `team:` owner.
- `bot-machine.test.ts`: the host refuses a value of another shape, and a value the port refuses.
- `bot-machine.test.ts`: a host with no computers port, and a port without `place`, refuse the bot with a sentence.
- `bot-machine.test.ts`: a `mounted` answer makes the folder on this host, and an `inside` answer makes none.
- `computer-bot-machine.test.ts`: `place` answers a missing profile, a profile that is not disposable, a missing machine, `mounted` and `inside`.
- Run `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary`, and expect no error.

## Resume

Done on 2026-12-04. The `ahpd.keeper` label and its reader `keeperOf` came in this task rather than task 02, because `place` refuses a machine kept for another bot. The maker is asked `computer:write` also at an edit that names another `computer`. The bot plugin reads `computerId` and `refusalReason` from the sdk.

