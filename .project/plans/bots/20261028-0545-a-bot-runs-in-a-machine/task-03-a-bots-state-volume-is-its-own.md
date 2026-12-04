---
title: A bot's state volume is its own
status: done
depends: [task-02-a-bots-machine-lives-as-long-as-the-bot.md]
layer: "packages/computer"
refs:
  - "[code://packages/computer/src/plugin.ts#L1365-L1380](../../../../packages/computer/src/plugin.ts#L1365-L1380) - each state volume named at make, by the machine's owner"
  - "[code://packages/computer/src/runtime.ts#L133-L157](../../../../packages/computer/src/runtime.ts#L133-L157) - `stateVolumeOf`, the one place a state volume is named"
---

## Objective

A machine kept for `bot:<slug>` names each state volume for the keeper rather than for the owner.
Two bots of one person keep two sign-ins, and the bot's owner still pays for the machine.

## Files

- `UPDATE: packages/computer/src/plugin.ts:1365-1380` - name the state owner from the spec's keeper where there is one.
- `UPDATE: packages/computer/src/runtime.ts:133-157` - say in `stateVolumeOf`'s comment that the owner piece is the keeper for a bot's machine.
- `UPDATE: packages/computer/test/computer-bot-machine.test.ts` - the state volume of two bots of one owner.

## Steps

1. Pass `asked.keeper ?? asked.owner` as the owner piece of `stateVolumeOf` in the wrapped `run`.
2. Keep the bot's owner as the machine's owner label, which the up-time charge reads.
3. Leave a profile with `stateScope: shared` on its one volume for every owner.
4. Update the comment of `stateVolumeOf` with the keeper.

## Validation

- `computer-bot-machine.test.ts`: two keepers of one owner get two state volumes, each named for its keeper.
- `computer-bot-machine.test.ts`: the kept machine carries the bot's owner as its owner label.
- Run `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary`, and expect no error.

## Resume

Done on 2026-12-04. The keeper reaches the wrapped `run` on the machine spec of task 02, so one line names the state owner.

