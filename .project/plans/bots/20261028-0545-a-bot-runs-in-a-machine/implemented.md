---
title: A bot runs in a machine - implemented
date: 2026-12-11
refs:
  - git://aa91a554a - the merge of #676
  - "[code://packages/bot/src/provider.ts](../../../../packages/bot/src/provider.ts) - the make check, the release at delete and at an edit, and the edit that waits for the machine"
  - "[code://packages/computer/src/plugin.ts](../../../../packages/computer/src/plugin.ts) - `place`, the kept machine, `release`, `readFile` and `writeFile`"
  - "[code://packages/sdk/src/machines/computers.ts](../../../../packages/sdk/src/machines/computers.ts) - `placeOf` and `ownMachine`, the host's side of the port"
---

A bot that names a machine now has it checked when it is made. The maker needs `computer:write`. The computer plugin answers whether the bot's folder is mounted into the machine or lives inside it. A `disposable:` machine is kept for the bot under the label `ahpd.keeper`, with a state volume of its own. It goes when the bot is deleted or its agent changes. A bot's folder may be inside a machine that is offline. An edit to its `AGENTS.md` then waits in the record, and is written before the next Back starts.

## What was built

- [`code://packages/sdk/src/types/computers.ts#L326-L370`](../../../../packages/sdk/src/types/computers.ts#L326-L370) - `MachinePlaceAsked`, `MachinePlace`, `MachineKeeper` and `MachineFileRead`.
- [`code://packages/sdk/src/types/computers.ts#L685-L729`](../../../../packages/sdk/src/types/computers.ts#L685-L729) - the optional `place`, `keeperOf`, `keptMachine`, `release`, `readFile` and `writeFile` of `ComputerPort`.
- [`code://packages/sdk/src/machines/computers.ts#L96-L135`](../../../../packages/sdk/src/machines/computers.ts#L96-L135) - `placeOf`, which refuses a port without `place` with a sentence, and `ownMachine`, which refuses a machine kept for another keeper.
- [`code://packages/sdk/src/types/plugin.ts#L1207-L1232`](../../../../packages/sdk/src/types/plugin.ts#L1207-L1232) - `PluginHost.placeMachine`, `releaseMachine`, `readMachineFile` and `writeMachineFile`, served in [`plugins.ts#L1865-L1870`](../../../../packages/sdk/src/plugins/plugins.ts#L1865-L1870).
- [`code://packages/computer/src/runtime.ts#L1221`](../../../../packages/computer/src/runtime.ts#L1221) - `MACHINE_KEEPER`, the `ahpd.keeper` label, read by `keeperOf`.
- [`code://packages/computer/src/plugin.ts#L2233-L2391`](../../../../packages/computer/src/plugin.ts#L2233-L2391) - `readFile`, `writeFile`, `place` and the kept machine's `keeperOf`, `keptMachine` and `release`.
- [`code://packages/bot/src/record.ts#L124-L130`](../../../../packages/bot/src/record.ts#L124-L130) - `machineFolder` and `agentsWaiting` on the record, and `folderHere` at [L198-L199](../../../../packages/bot/src/record.ts#L198-L199).
- [`code://packages/bot/src/provider.ts#L838-L843`](../../../../packages/bot/src/provider.ts#L838-L843) - a make or a new `computer` asks `computer:write` and `placeMachine`.
- [`code://packages/bot/src/provider.ts#L895`](../../../../packages/bot/src/provider.ts#L895) and [`#L973`](../../../../packages/bot/src/provider.ts#L973) - the machine is released at an edit that changes the agent or `computer`, and at delete.
- [`code://packages/bot/src/provider.ts#L578-L647`](../../../../packages/bot/src/provider.ts#L578-L647) - the write through the machine, and the waiting edit written before a Back starts.
- [`code://packages/bot/src/chat.ts#L1445`](../../../../packages/bot/src/chat.ts#L1445) - `placeSession` answers the bot's kept machine for a `disposable:` value.
- `docs/plugins/BOTS.md`, `docs/plugins/COMPUTERS.md`, `.project/specs/bots.md` and `docs/updates/v0_17.md` - the machine of a bot, the port members and the release notes.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #676, merged 2026-12-04; all 18 CI checks passed.
- `packages/bot/test/bot-machine.test.ts`, 13 cases: the make check, the grant, the refusal, the release at delete and at an edit, and the edit that waits.
- `packages/computer/test/computer-bot-machine.test.ts`, 6 cases: `place`, the kept machine, its state volume, its release and the file reads and writes.

## Departures from the plan

- The `ahpd.keeper` label and `keeperOf` came in task 01 rather than task 02, because `place` refuses a machine kept for another bot.
- The port finds a bot's machine by inspecting each listed machine, because a listing does not carry every label.
- No `agentsText` was added: `writeAgents` already merged the parts into a text, so `writeAgentsFile` is unchanged.
- After the review on #676, an edit that changes the agent of a `disposable:` bot, or its `computer`, releases its machine.

## Left for later

- none
