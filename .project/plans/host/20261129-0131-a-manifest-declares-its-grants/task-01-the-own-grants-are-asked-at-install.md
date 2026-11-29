---
title: The own grants are asked at install
status: done
depends: []
layer: "server"
refs:
  - git://33683afcd - beorn's fork: the manifest `grants` and the install's consent, in `packages/server/src/install.ts` and `packages/server/src/commands/plugin.ts`
  - "[code://packages/server/src/plugins.ts#L556-L561](../../../../packages/server/src/plugins.ts#L556-L561) - the field `needs`"
  - "[code://packages/server/src/install.ts#L518](../../../../packages/server/src/install.ts#L518) - `InstallOptions`"
---

## Objective

A manifest names its own connection's grants in `ahpd.grants`, and `ahpd plugin install` prints them and writes them into the entry only on consent.
An entry with no `grants`, on a host with no users, still gets the manifest's list at load.

## Files

- `UPDATE: packages/server/src/plugins.ts:556-561` - the manifest field `needs` becomes `grants`.
- `UPDATE: packages/server/src/plugins.ts:628` - the reader takes `ahpd.grants` of a package.json, or `grants` of a standalone manifest.
- `UPDATE: packages/server/src/plugins.ts:1552-1565` - the runtime rule reads `manifest.grants`, and its problem lines name `ahpd.grants`.
- `UPDATE: packages/server/src/install.ts:518` - `InstallOptions` takes `grant` and `confirm`, as beorn's fork has them.
- `UPDATE: packages/server/src/install.ts:729` - the install prints the asked list and writes it into the entry on `--grant` or a yes.
- `UPDATE: packages/server/src/commands/plugin.ts:255-300` - the `--grant` flag, and a terminal prompt only where a person can answer.
- `UPDATE: packages/server/src/commands/options.ts:1253` - the `grant` field beside `noEnable`.
- `UPDATE: packages/push/package.json:78` - `needs` becomes `grants`.
- `UPDATE: packages/webhook/package.json:77` - `needs` becomes `grants`.
- `UPDATE: packages/server/test/fixtures/plugin-connect/package.json` - `needs` becomes `grants`.
- `UPDATE: packages/server/test/plugin-install.test.ts` - the consent cases.
- `UPDATE: docs/plugins/PLUGINS.md:1247` - the plugin connection section names `grants`.
- `UPDATE: docs/plugins/PLUGINS.md:1641` - the manifest row `grants`, and one sentence on how it differs from the root's `ahpd.grants`.
- `UPDATE: docs/updates/v0_16.md` - the rc.2 Security line names `ahpd.grants` and the install's question.
- `UPDATE: docs/server/PLUGINS.md` - the `--grant` row in the CLI table, beside `--no-enable`.

## Steps

1. Read `git show 33683afcd -- packages/server` in `/github/ahpd`, and copy the install's consent shape.
2. Rename the manifest field `needs` to `grants` in the type, the reader, the runtime rule and every manifest.
3. Give `InstallOptions` the `grant` flag and the `confirm` callback, as beorn's fork does.
4. Print the asked grants before the install asks anything, in the words `<name> asks for <grants>`.
5. Write the list into the entry only on `--grant`, or on a yes at a terminal.
6. Ask nothing on a pipe, with `--json`, served, with `--no-enable`, or when the entry already holds every asked grant.
7. Put the asked list and the consent in the JSON answer, as beorn's `grants` block.
8. Add the install cases to `plugin-install.test.ts`.
9. Update PLUGINS.md and the rc.2 line.

## Validation

- `plugin-install.test.ts`: `--grant` writes the asked grants into the entry.
- `plugin-install.test.ts`: a yes writes them, and a no writes none.
- `plugin-install.test.ts`: a served install and a `--json` install ask nothing and write nothing.
- `plugin-grants-no-users.test.ts` and `plugin-connect.test.ts` pass with the field renamed.
- The server suite passes through the test queue.

## Resume

Built on 2026-11-29. The manifest field `needs` is `grants` in the reader, the runtime rule, push, webhook and the plugin-connect fixture. `ahpd plugin install` prints `<name> asks for <grants>`, and writes the list into the entry only with `--grant` or a yes at a terminal. The JSON answer carries `grants` with `asked`, `consented` and `granted`, as in git://33683afcd.

The install reads the list with `manifestGrants`, the reader the loader uses. A list that is not grants is refused at load, and the install uninstalls the package. The runtime rule still drops one bad grant of an entry with a line.

An entry that carries its own manifest has an `id`, and its `grants` is the entry's list. `inlineManifestOf` leaves `grants` out of the manifest it reads from the entry, so an entry may keep a wildcard.

Files the task did not name: `holds` is exported from `@ahpd/sdk` for the install. `grant` is in the served fields too, as in git://33683afcd. `server-http.test.ts` pins the new JSON answer. `server-cli-verbs.test.ts` has a `--json` case. The fake npm takes `FAKE_NPM_AHPD`, so the two cases land a manifest that asks for grants. `webhook-needs.test.ts` reads `ahpd.grants`.

Two new cases pass on the old code, because the old code writes nothing: a no at a terminal, and an entry that holds `probe:*`. Every other new case fails on the old code.
