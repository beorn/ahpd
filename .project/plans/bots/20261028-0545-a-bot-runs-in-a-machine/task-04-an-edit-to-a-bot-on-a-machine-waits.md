---
title: An edit to a bot on a machine waits for the machine
status: done
depends: [task-02-a-bots-machine-lives-as-long-as-the-bot.md]
layer: "packages/sdk, packages/computer, packages/bot"
refs:
  - "[code://packages/bot/src/wake.ts#L499-L507](../../../../packages/bot/src/wake.ts#L499-L507) - the Back start, where a waiting edit is written"
  - "[code://packages/bot/src/provider.ts#L725-L742](../../../../packages/bot/src/provider.ts#L725-L742) - the write of the parts, which goes through the machine for a folder inside it"
  - "[code://packages/bot/src/folder.ts#L139-L147](../../../../packages/bot/src/folder.ts#L139-L147) - `writeAgentsFile`, whose merge of the parts a text in a machine needs too"
  - "[code://packages/sdk/src/machines/computers.ts#L43-L85](../../../../packages/sdk/src/machines/computers.ts#L43-L85) - the shared readers of a `computer` value, where the check of the bot's own machine goes"
  - "[code://packages/computer/src/plugin.ts#L2064-L2081](../../../../packages/computer/src/plugin.ts#L2064-L2081) - `ranIn`, a command run in a machine through its descriptor"
---

## Objective

This task applies to a bot whose folder is inside its machine, such as a VM.
The host reads and writes that bot's `AGENTS.md` through the machine when the machine is online.
The record keeps the last parts that the host read, and the UI shows them while the machine is offline.
An edit while the machine is offline waits in the record, and the next start of a Back writes it.
The host refuses a file read or write in a machine that is not the bot's own.

## Files

- `UPDATE: packages/sdk/src/types/computers.ts` - the optional `ComputerPort.readFile` and `writeFile`.
- `UPDATE: packages/sdk/src/types/plugin.ts` - the optional `PluginHost.readMachineFile` and `writeMachineFile`.
- `UPDATE: packages/sdk/src/machines/computers.ts` - `ownMachine`, the one check that a machine is the keeper's own.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - serve the two readers through `ownMachine`.
- `UPDATE: packages/computer/src/plugin.ts` - `readFile` and `writeFile` on the port, run in the machine.
- `UPDATE: packages/bot/src/folder.ts` - `agentsText`, the merge of the parts into a text, shared with `writeAgentsFile`.
- `UPDATE: packages/bot/src/record.ts` - `agentsWaiting` on the record.
- `UPDATE: packages/bot/src/provider.ts` - write the parts through the machine, or keep the edit as waiting.
- `UPDATE: packages/bot/src/wake.ts` - write a waiting edit, or read the last parts, before a Back starts.
- `UPDATE: packages/bot/src/plugin.ts` - hand the two readers to the provider and the wake.
- `UPDATE: packages/bot/test/bot-machine.test.ts` - the offline edit, the offline read, and another bot's machine.
- `UPDATE: packages/computer/test/computer-bot-machine.test.ts` - the file read and write in a kept machine.

## Steps

1. Add the optional `readFile` and `writeFile` to `ComputerPort`, with TSDoc comments.
2. Add `ownMachine` in `packages/sdk/src/machines/computers.ts`, which refuses a machine kept for another keeper.
3. Serve `readMachineFile` and `writeMachineFile` through `ownMachine`, and answer an offline machine as offline.
4. Implement `readFile` and `writeFile` in the computer plugin with a shell command in the machine.
5. Move the merge of `writeAgentsFile` into `agentsText`, and use it for both writes.
6. Write an edit through the machine, and keep it in the record with `agentsWaiting` when the machine is offline.
7. Answer the record's parts on a read, so the UI shows the last parts or the waiting edit.
8. Write a waiting edit before a Back starts, and clear `agentsWaiting`.
9. Read the file before a Back starts when nothing waits, and keep its parts as the last parts.

## Validation

- `bot-machine.test.ts`: an edit while the machine is offline waits, and the next Back start writes it.
- `bot-machine.test.ts`: a read while the machine is offline answers the last parts.
- `bot-machine.test.ts`: the host refuses a file write for a bot that names another bot's machine.
- `computer-bot-machine.test.ts`: a file written in a kept machine reads back, and a missing file reads as missing.
- Run `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary`, and expect no error.

## Resume

Done on 2026-12-04. `writeAgents` in `agents.ts` already merges the parts into a text, so no `agentsText` was added and `writeAgentsFile` is unchanged. The sync is the provider's `sync`, which the wake calls through a seam. A host reader answers a machine it cannot reach as offline, and a machine kept for another bot as a refusal. The docs, the spec and the release notes went with this task.

