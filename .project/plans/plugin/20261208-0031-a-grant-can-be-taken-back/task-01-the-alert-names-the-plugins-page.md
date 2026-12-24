---
title: The alert names the plugin's page
status: done
depends: []
layer: "server, docs"
refs:
  - "[code://packages/server/src/plugins.ts#L1757-L1765](../../../../packages/server/src/plugins.ts#L1757-L1765) - the load alert and log line"
  - "[code://packages/server/test/plugin-connect.test.ts#L271](../../../../packages/server/test/plugin-connect.test.ts#L271) - the case that quotes the line whole"
---

## Objective

The line for an entry that lacks a grant says a client can allow it on the plugin's page.
It keeps the command and the file.
The line is the alert on the plugin's row and the daemon log line, as today.

## Files

- `UPDATE: packages/server/src/plugins.ts:1757-1765` - add the plugin's page to the line's ways to grant.
- `UPDATE: packages/server/test/plugin-connect.test.ts:271` - the quoted line.
- `UPDATE: packages/server/test/plugins-channel.test.ts` - the row's alert names the page.
- `UPDATE: docs/plugins/PLUGINS.md` - the line names the plugin's page.

## Steps

1. Name the plugin's page in a client as the first way to grant, before the command and the file.
2. Update the case in `plugin-connect.test.ts` that quotes it.
3. Assert in `plugins-channel.test.ts` that the row's alert names the page.
4. Say in `PLUGINS.md` that the line names the page, the command and the file.

## Validation

- `node tools/test-run.mjs packages/server/test/plugin-connect.test.ts packages/server/test/plugins-channel.test.ts` passes.
- `rg -n "does not grant; run" packages docs` finds no copy of the old words.

## Resume

- **Done 2026-12-08:** the line reads "...which its entry does not grant; allow them on the plugin's page in a client, run ahpd plugin install --grant <source>, or add them to its entry's grants".
- **Found:** a row needs nothing new to be marked: `ungranted` is on every row whose entry lacks a grant, loaded or not.
