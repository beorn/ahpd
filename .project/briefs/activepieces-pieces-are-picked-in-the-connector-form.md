---
title: Activepieces pieces are picked in the connector form
created: 2026-12-14
refs:
  - git://9b8d93a65 - the commit of this repository the facts were checked at
  - "[code://packages/activepieces/src/plugin.ts#L412-L530](../../packages/activepieces/src/plugin.ts#L412-L530) - `apply`, which installs each piece the `pieces` option names and registers one adapter for each"
  - "[code://packages/activepieces/package.json#L95-L104](../../packages/activepieces/package.json#L95-L104) - the `pieces` option: package names, each with an optional version"
  - "[code://packages/server/src/pluginschannel.ts#L141-L158](../../packages/server/src/pluginschannel.ts#L141-L158) - `apply`, which loads changed plugin options again without a restart"
  - https://www.npmjs.com/search?q=%40activepieces%2Fpiece- - every piece is an npm package named `@activepieces/piece-<name>`
---

# Activepieces pieces are picked in the connector form

A person who wants a Slack connector picks Slack in the form that makes the connector, and the daemon does the rest.
Today the person first writes `@activepieces/piece-slack` into the plugin's `pieces` option, and only then does the connector form offer Slack.
Softov asked on 2026-12-14 for the Activepieces setup to be easier to configure, after a plugin with no `pieces` failed to load.
Since 0.17.0-rc.3 a plugin with no pieces loads and says which option to fill, which removes the failure but not the typing.

## What others do

- Activepieces lists its pieces in the flow builder, with a search box and a logo for each.
- n8n installs a community node from npm when a person types its name in its settings.
- Neither was checked at a version for this brief, as *Open points* says.

## What ahpd has today

- The `pieces` option is the only way to name a piece, as [`code://packages/activepieces/package.json#L95-L104`](../../packages/activepieces/package.json#L95-L104) declares it.
- `apply` installs a missing piece into the plugin's own `installed/` folder.
- It registers one adapter for each piece that loads, as [`code://packages/activepieces/src/plugin.ts#L412-L530`](../../packages/activepieces/src/plugin.ts#L412-L530) does.
- The connector form in ahpw lists the registered adapters only, so a piece that is not named in `pieces` is not there to pick.
- The plugins channel writes plugin options and applies them again without a restart, as [`code://packages/server/src/pluginschannel.ts#L141-L158`](../../packages/server/src/pluginschannel.ts#L141-L158) says.
- Nothing lists the pieces that could be installed.

## Who writes

| Writer | What it writes | What the change does to it |
|---|---|---|
| A person in the plugin's options form | `pieces` | Still allowed; the form and the picker write the same list |
| A person in `config.json` | `pieces` | Still read as it is |
| The new picker | `pieces`, through the plugins channel | New writer: adds one name and applies the options again |

## The change

- The plugin answers a catalogue of the `@activepieces/piece-*` packages on npm.
- Each entry has the name, title, logo and auth kind, kept in a cache with an age.
- The pieces the plugin already offers are marked in the catalogue as installed.
- The connector form in ahpw shows the catalogue below the installed adapters, with a search box.
- Picking a piece that is not installed adds its name to `pieces` and applies the options again.
- The form then waits for the piece's adapter and shows its fields.
- The plugin's row says how the install ended, as it does for a name written by hand today.
- Removing the last connector of a piece does not remove the piece; the options form still does that.
- The options form shows `pieces` as a searchable multi-select of the same catalogue.

## Open points

- Where the catalogue comes from: the npm search API, or a list the plugin ships and refreshes at release time. The npm search answers at most 250 names a page and needs no key.
- Whether the picker asks before it installs, since a piece is third-party code that runs in the engine.
- Whether a person without the right to write plugin options sees the catalogue at all.
- Which channel and verb the picker uses to add one name.
  The plugins channel has `options` and `apply`, and the checks of each are not read yet.
- How Activepieces and n8n list and install pieces, checked at a version.
