---
title: A manifest declares its grants - implemented
date: 2026-11-29
refs:
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts)"
  - "[code://packages/server/src/install.ts](../../../../packages/server/src/install.ts)"
  - "[code://packages/sdk/src/plugins/plugins.ts](../../../../packages/sdk/src/plugins/plugins.ts)"
---

A plugin's manifest declares two lists: `grants`, what its own connection needs, and `callerGrants`, what a caller needs to use what it serves. `ahpd plugin install` prints both, and writes `grants` into the entry only with `--grant` or a yes at a terminal. The loader advertises `callerGrants` in the root's `ahpd.grants`, and refuses a plugin whose registrations need a grant its list does not name.

## What was built

- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) - the manifest reads `ahpd.grants` and `ahpd.callerGrants`, and refuses a list that is not grants or holds a wildcard. `manifestGrants` is the one reader the install and the loader share. `loadOne` refuses `PLUGIN_GRANTS_UNDECLARED`, closes a refused plugin with `abandon`, and logs one line for a manifest with no `callerGrants`. The runtime rule reads `manifest.grants`.
- [`code://packages/server/src/install.ts`](../../../../packages/server/src/install.ts) - the install prints `<name> asks for <grants>` and `Roles that use <name> must hold <grants>`, asks at a terminal, and writes the grants on `--grant` or a yes.
- [`code://packages/server/src/commands/plugin.ts`](../../../../packages/server/src/commands/plugin.ts) - the `--grant` flag, the terminal prompt only where a person can answer, and the `grants` block of the JSON answer.
- [`code://packages/sdk/src/plugins/plugins.ts`](../../../../packages/sdk/src/plugins/plugins.ts) - `grantsRequiredBy`, and the fold that advertises the declared grants and reports a declared word nothing asks for.
- push, bot, computer and tasks declare `callerGrants`. push and webhook declare `grants`.

## Verified

- `plugin-install.test.ts`: 16 new cases and 1 extended case. Two cases pass on the old code too, because the old code writes nothing: a no at a terminal, and an entry that holds `probe:*`.
- `plugin-grants.test.ts`: 14 cases, each failing with the task 02 source reverted.
- `plugin-contracts.test.ts`: push, bot, computer and tasks load with their lists and no grant lines.
- `server-http.test.ts` and `server-cli-verbs.test.ts`: a served install and a `--json` install ask nothing and write no grants.
- The sdk, server, push, webhook, bot, computer and tasks suites pass through the test queue. `computer-git-fetch.test.ts` failed once on a temp folder that another test file made at the same time, and passed on the next run.

## Departures from the plan

- An entry that carries its own manifest keeps its `grants` as the entry's list. `inlineManifestOf` leaves `grants` out of the manifest it reads from the entry, so an entry may keep a wildcard.
- A manifest with a bad grant is refused at load, as git://33683afcd does. An entry's bad grant is still dropped with a line.
- The refusal `PLUGIN_GRANTS_UNDECLARED` is in `loadOne`, where git://33683afcd has it, and not in the fold: the fold cannot drop one plugin.
- `abandon` closes only the new refusals. git://33683afcd also uses it where `apply` throws and for the vault refusal.
- `PluginManifest` has `callerGrants` only, as task 02 says. git://33683afcd also puts the own `grants` there.
- The install cases for `callerGrants` are in `plugin-install.test.ts`, beside the install's fake npm, and not in `plugin-grants.test.ts`.
- Files the tasks did not name: `holds` and `grantsRequiredBy` are exported from `@ahpd/sdk`, and `schemeOperations` from `root.ts`. `grant` is in the served fields, as in git://33683afcd. The fake npm takes `FAKE_NPM_AHPD`. `webhook-needs.test.ts` reads `ahpd.grants`. The tests use `clearFolder`.
- A plugin file inside a package takes that package's manifest by `nearestManifest`. The fixture `slow.mjs` moved to its own folder with a `plugin.json`, and its case names that `plugin.json`. The loader reads a `plugin.json` beside a file only outside a plugin package. Also, the operation fixture in `plugin-live.test.ts` declares `svc:restart`.

## Left for later

- none.
