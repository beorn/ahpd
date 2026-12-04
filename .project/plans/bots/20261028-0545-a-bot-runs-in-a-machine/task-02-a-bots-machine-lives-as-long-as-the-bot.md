---
title: A bot's machine lives as long as the bot
status: done
depends: [task-01-a-bots-machine-is-checked-at-make.md]
layer: "packages/sdk, packages/computer, packages/bot"
refs:
  - "[code://packages/bot/src/chat.ts#L1421-L1434](../../../../packages/bot/src/chat.ts#L1421-L1434) - `placeSession`, which answers the keeper"
  - "[code://packages/sdk/src/host/machines.ts#L555-L603](../../../../packages/sdk/src/host/machines.ts#L555-L603) - `placedIn`, which hands the keeper to the port and marks no kept machine to go"
  - "[code://packages/computer/src/plugin.ts#L2355-L2472](../../../../packages/computer/src/plugin.ts#L2355-L2472) - the machine made from a profile, which a keeper finds again"
  - "[code://packages/computer/src/runtime.ts#L1140-L1190](../../../../packages/computer/src/runtime.ts#L1140-L1190) - the labels a machine keeps"
  - "[code://packages/bot/src/provider.ts#L761-L782](../../../../packages/bot/src/provider.ts#L761-L782) - `delete`, which releases the machine"
---

## Objective

A bot from a profile has one machine, kept for `bot:<slug>`, that every talk with the bot runs in.
No delay removes it, its owner is the bot's owner, and deleting the bot removes it.

## Files

- `UPDATE: packages/sdk/src/types/computers.ts` - `MachineKeeper`, the optional `MachineSource.keeper`, and the optional `ComputerPort.release`, `keeperOf` and `keptMachine`.
- `UPDATE: packages/sdk/src/types/agent.ts:279-288` - the optional `SessionPlace.machine`.
- `UPDATE: packages/sdk/src/types/plugin.ts` - the optional `PluginHost.releaseMachine`.
- `UPDATE: packages/sdk/src/plugins/plugins.ts` - serve `releaseMachine`.
- `UPDATE: packages/sdk/src/host/machines.ts:555-603` - hand the keeper and its owner to `openComputer`, and mark no kept machine to go.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts` - pass the placed keeper to `placedIn`.
- `UPDATE: packages/computer/src/runtime.ts` - the `ahpd.keeper` label, `keeperOf`, and `keeper` on `MachineSpec`.
- `UPDATE: packages/computer/src/vm.ts` - keep the label on a VM.
- `UPDATE: packages/computer/src/plugin.ts` - `create` finds or makes the kept machine, and `release`, `keeperOf` and `keptMachine` on the port.
- `UPDATE: packages/bot/src/chat.ts:1421-1434` - answer the keeper and the bot's owner for a source.
- `UPDATE: packages/bot/src/provider.ts` - release the machine on a delete, and on an edit that changes the bot's agent.
- `UPDATE: packages/bot/test/bot-machine.test.ts` - the keeper of a talk and the delete.
- `UPDATE: packages/computer/test/computer-bot-machine.test.ts` - one machine for two sessions, no delay, and the release.

## Steps

1. Add `MachineKeeper` and the optional `keeper` to `MachineSource`, with TSDoc comments.
2. Add the optional `release`, `keeperOf` and `keptMachine` to `ComputerPort`.
3. Add the optional `machine` to `SessionPlace`, and pass it from `createSession` to `placedIn`.
4. Hand `keeper` and the keeper's owner to `openComputer`, and skip `disposables.add` for a kept machine.
5. Add `MACHINE_KEEPER` to the labels, write it at run, and read it with `keeperOf`.
6. Find the running kept machine in `create`, and start a stopped one.
7. Make a new kept machine with the keeper label, its profile label and no disposable label.
8. Serve `release`, `keeperOf` and `keptMachine` from the same label.
9. Add `PluginHost.releaseMachine`, which does nothing where the port has no `release`.
10. Answer `machine: { keeper: 'bot:<slug>', owner }` from `placeSession` for a `disposable:` value.
11. Release the machine in `delete` after the tombstone, and report a failure as a problem line.
12. Release a `disposable:` bot's machine when an edit changes its `computer` or the agent that `namedBy` resolves.
13. Set `agentsWaiting` after that release for a bot whose folder was inside the machine.

## Validation

- `computer-bot-machine.test.ts`: two sessions with one keeper run in one machine.
- `computer-bot-machine.test.ts`: a kept machine is still there after its sessions leave and the delay passes.
- `computer-bot-machine.test.ts`: `release` removes the kept machine, and leaves another keeper's machine.
- `bot-machine.test.ts`: a talk with a bot from a profile hands the port the keeper and the bot's owner.
- `bot-machine.test.ts`: a delete asks the port to release `bot:<slug>`.
- `bot-machine.test.ts`: an agent change releases the kept machine, and an edit that keeps the agent releases nothing.
- `bot-machine.test.ts`: an agent change of a bot on a `computer://` machine releases nothing.
- Run `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary`, and expect no error.

## Resume

Done on 2026-12-04. The keeper label came in task 01. The port finds a bot's machine by inspecting each listed machine, because a listing does not carry every label. A release that fails is a problem line, and the bot is gone all the same.
On 2026-12-04, after the review, an edit that changes the agent of a bot with a `disposable:` value releases its machine. The agent is `namedBy(bot).agent`, the same one the wake compares, so a model change releases nothing. The reviewer added the release on a change of `computer`, because `create` reuses the machine kept for the bot whatever its profile. A release that fails is a problem line, as at a delete.

