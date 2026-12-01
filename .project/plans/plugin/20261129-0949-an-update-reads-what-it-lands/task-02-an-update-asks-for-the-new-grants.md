---
title: An update asks for the new grants
status: implemented
depends: [task-01-a-landed-version-that-cannot-load-goes-back.md]
layer: "server"
refs:
  - git://86b6953a3 - beorn's fork: the lines that name asked and unused grants
  - "[code://packages/server/src/install.ts#L875-L905](../../../../packages/server/src/install.ts#L875-L905) - the install's consent, `asksOf` and `addPluginGrants`"
  - "[code://packages/server/src/commands/plugin.ts#L335-L380](../../../../packages/server/src/commands/plugin.ts#L335-L380) - `ahpd plugin update`"
---

## Objective

An update names each grant the new version asks that the entry lacks.
It also names each grant the entry holds that the new version no longer asks.
At a terminal it asks to grant the new ones, and writes them only on `--grant` or a yes.

## Files

- `UPDATE: packages/server/src/install.ts:978-1084` - the asked and unused grants of each moved package, and the consent.
- `UPDATE: packages/server/src/install.ts:924` - `UpdateOptions` takes `grant`, `confirm` and `report`, as `InstallOptions` does.
- `UPDATE: packages/server/src/commands/plugin.ts:335-380` - the `--grant` flag on update, and a terminal prompt only where a person can answer.
- `UPDATE: packages/server/test/plugin-install.test.ts` - the consent cases.
- `UPDATE: packages/server/test/server-cli-verbs.test.ts` - a `--json` update asks nothing.
- `UPDATE: docs/plugins/PLUGINS.md` - the update section says what it asks.
- `UPDATE: docs/server/PLUGINS.md` - `ahpd plugin update <name> --grant` in the CLI table.
- `UPDATE: docs/updates/v0_16.md` - one line for the plan in the newest section, under Plugins.

## Steps

1. Compare each moved package's `grants` with its entry's `grants`.
2. Print `<name> now asks for <grants>` for each grant the entry lacks, before anything asks.
3. Print `<name> no longer asks for <grants>` for each grant the entry holds that the new version does not ask, and remove none.
4. Write the asked grants into the entry on `--grant`, or on a yes at a terminal, with `addPluginGrants`.
5. Ask nothing on a pipe, with `--json`, served, or when the entry already holds every asked grant.
6. Put the asked, unused, consented and granted lists in the JSON answer, as the install's `grants` block.
7. Add the cases, the docs lines and the notes line.

## Validation

- `plugin-install.test.ts`: an update to a version that asks one more grant prints it, and a yes writes it.
- `plugin-install.test.ts`: a no writes nothing, and an unused grant stays in the entry.
- `server-cli-verbs.test.ts`: a `--json` update asks nothing and writes nothing.
- The server suite passes through the test queue.

## Resume

Implemented on 2026-11-29, on top of task 01.

- `updatePlugins` compares each moved plugin's landed manifest with its entry. It says `<name> now asks for <grants>` for each grant the entry lacks, then `<name> no longer asks for <grants>` for each grant the entry holds and the manifest does not ask. No grant is removed.
- `UpdateOptions` gains `configFile`, `grant`, `confirm` and `report`, as `InstallOptions` has them. The comparison reads the entry through `pluginEntry` and reuses `asksOf`, `holds` and `addPluginGrants`, so there is one consent path. `configFile` was needed to read the entry; it defaults to `config.json` beside the configuration directory.
- A configuration that cannot be read is said once, and the update stands. The packages already moved, and refusing now would leave them moved and silent.
- The CLI update takes `--grant` and reads the file `configPath` names, or the served one. It asks at a terminal only when the answer is not a payload, not served, and there is a terminal. It puts `{ asked, unused, consented, granted }` in its JSON `grants` block when a moved package's entry was compared. A no-op or sdk-only update answers no block, as before.
- Both doors changed once: the served `x-ahpd-plugins/update` passes its own `configFile` and no `grant`, `confirm` or `report`, so it names the grants and writes none. `pluginschannel.ts` is not in this task's Files; the line is needed because the served door's entry file is its own.
- Tests: `plugin-install.test.ts` 107 passed, `plugins-channel.test.ts` 59 passed, `server-cli-verbs.test.ts` 28 passed, and the server suite 2057 passed with 2 skipped.
- On the old code the four new `plugin-install.test.ts` cases and the new CLI case fail. Two guards cannot fail: the entry-already-holds-every-grant case and the served-door case pass on the old code too. The old code asks for and writes no grant.
