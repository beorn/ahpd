---
title: An update reads what it lands - implemented
date: 2026-11-29
refs:
  - git://cf9681298
  - "[code://packages/server/src/install.ts#L1010-L1242](../../../../packages/server/src/install.ts#L1010-L1242) - `updatePlugins`, its read, put-back and grants"
---

`ahpd plugin update` now reads the manifest of each version it lands. A version the loader would refuse goes back to the version that worked, with the reason. A version that asks for a grant its entry lacks is named. So is a grant the entry holds that the new version no longer asks. A terminal is asked to grant the new ones, and the grant is written only on a yes or `--grant`.

## What was built

- [`code://packages/server/src/install.ts#L1010-L1242`](../../../../packages/server/src/install.ts#L1010-L1242) - after each move, `updatePlugins` reads the landed manifest with `manifestGrants`. It puts the old version back through the same path a marketplace list uses, and compares the manifest's grants with the entry's.
- [`code://packages/server/src/install.ts#L923-L963`](../../../../packages/server/src/install.ts#L923-L963) - `UpdateReport` and the `UpdateOptions` fields `configFile`, `grant`, `confirm` and `report`, the same consent an install takes.
- [`code://packages/server/src/commands/plugin.ts#L336-L403`](../../../../packages/server/src/commands/plugin.ts#L336-L403) - the update's `--grant`, its terminal question, and the JSON `grants` block with `asked`, `unused`, `consented` and `granted`.
- [`code://packages/server/src/pluginschannel.ts#L895-L903`](../../../../packages/server/src/pluginschannel.ts#L895-L903) - the served update passes its own file and no consent, so it names the grants and writes none.
- [`docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md), [`docs/server/PLUGINS.md`](../../../../docs/server/PLUGINS.md) and [`docs/updates/v0_16.md`](../../../../docs/updates/v0_16.md) - the update section and the release note say what an update reads and asks.

## Verified

- `packages/server/test/plugin-install.test.ts` 107 passed, `packages/server/test/plugins-channel.test.ts` 59 passed, `packages/server/test/server-cli-verbs.test.ts` 28 passed, `packages/server/test/server-update.test.ts` 25 passed.
- The `packages/server` suite passed 2057 tests, with 2 skipped, through the shared test queue.
- `pnpm typecheck` passed.
- On the old code, the task 01 refusal cases fail in all four test files. The task 02 cases fail in `plugin-install.test.ts` (four) and `server-cli-verbs.test.ts` (one). Two task 02 guards pass on the old code because it asks for and writes no grant: the entry-already-holds-every-grant case, and the served-door case.

## Departures from the plan

- `packages/server/src/pluginschannel.ts` was touched although task 02's Files do not list it. The served update needs its own `configFile` to read the entry, one line, as beorn's commit does.
- The JSON `grants` block is present only when an update compared a moved package's entry. An update that moved nothing, or only the sdk, answers no block, so its existing JSON answer is unchanged.
- `UpdateOptions` gained `configFile` beside the three fields task 02 names. The entry comparison cannot read an entry without it, and it defaults to `config.json` beside the configuration directory.

## Left for later

- `check-windows` was not run; the plan's final checklist names it.
- beorn's reload of moved packages before a refusal stops the command was left out. The task 01 docs no longer say it happens, and it is not part of either task's steps.
