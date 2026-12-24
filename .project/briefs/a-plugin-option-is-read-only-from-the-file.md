---
title: A plugin option is read only from the file
created: 2026-12-23
refs:
  - git://1a5486bab - ahpd main when the facts were checked
  - "[code://packages/server/src/commands/plugin.ts#L629-L666](../../packages/server/src/commands/plugin.ts#L629-L666) - `plugin config`, `config set` and `config unset`, served over HTTP"
  - "[code://packages/server/src/commands/plugin.ts#L655](../../packages/server/src/commands/plugin.ts#L655) - `plugin config set` takes `plugin:options`"
  - file:///github/ahp-review/ahpd-forks/beorn-ahpd/services-and-deploy/INTENT.md - section 6, `remoteCommands` read only from the file on the machine
---

# A plugin option is read only from the file

Some options decide whether a client may run code on the machine, such as the services plugin's `remoteCommands`.
A client must not be able to turn such an option on.
Only a person who edits the config file on the machine may.

## What others do

- **beorn's services plugin** keeps its switch under a `config.json` key that no AHP client can write, as the services review records.

## What ahpd has today

- **`ahpd plugin config set`** writes one option, and is served over HTTP as `/plugin/config/set`.
- **It takes `plugin:options`.** Anyone who holds that grant can change any option of any plugin.
- **No option is marked** as read only from the file.

## Who writes

- **`ahpio/ahpd` has no open PR**, at `1a5486bab`.

## The change

- A plugin marks an option as one that a served command may not write.
- `plugin config set` and `unset` refuse a marked option over HTTP and AHP, and write it at the terminal.
- A client reads that the option is marked, so it does not offer to change it.

## Open points

1. **Where the mark is.** In the plugin's options schema, or in the manifest.
2. **The terminal.** Whether `ahpd plugin config set` at the terminal still writes a marked option, or only an edit of the file does.
3. **`root/configChanged`.** Whether a client can reach plugin options through a root config change too. Not checked.
