---
title: An entry holds only what it lists
status: implemented
depends: []
layer: "server"
refs:
  - "[code://packages/server/src/plugins.ts#L1637-L1650](../../../../packages/server/src/plugins.ts#L1637-L1650) - the auto-grant at load"
  - "[code://packages/server/src/install.ts#L908-L915](../../../../packages/server/src/install.ts#L908-L915) - the \"nothing was granted\" line"
---

## Objective

A plugin entry with no `grants` holds no grant, on every host. The message an install prints is then what the loader does.

## Files

- `UPDATE: packages/server/src/plugins.ts:1637-1650` - remove the `asked` branch; an entry with no `grants` loads with none.
- `UPDATE: packages/server/src/plugins.ts` - say once at load, per plugin, the grants its manifest asks that its entry does not hold, with the command that gives them.
- `UPDATE: docs/` - the pages that say a host with no users grants the manifest's list; find them with `rg -n "no users" docs/`.
- `UPDATE: docs/updates/v0_16.md` - one line: a string entry no longer gets its manifest's grants, and the command to give them.
- `UPDATE: packages/server/test/` - the loader suite that pins the auto-grant; find it with `rg -ln "ahpd.grants" packages/server/test`.

## Steps

1. Remove the `asked` branch at `plugins.ts:1643` and the `from` choice that depends on it.
2. Add the load-time line for a manifest that asks grants its entry does not hold.
3. Change the loader test that expects the auto-grant to expect no grant and the line.
4. Correct the docs and add the notes line.

## Validation

- Case: on a host with no users, an entry `"@x/plugin"` whose manifest asks `terminal:write`.
- That entry loads with no grants, and the log names `terminal:write` and the command.
- An entry with `grants: ["terminal:write"]` loads with that grant, as before.
- `node tools/test-run.mjs packages/server/test/<the loader suite>` passes.

## Resume

- Built. The loader reads only the entry's `grants`, on every host. One problem line per plugin names the manifest's grants the entry does not hold, and `ahpd plugin install --grant <source>`.
- The loader suite that relied on the auto-grant is `packages/server/test/plugin-connect.test.ts`; `rg -ln "ahpd.grants"` does not find it. Its cases now pass the manifest's grants in the entry. A new case loads a string entry on a host with no users, and checks the refusal and the line.
- Docs: `docs/plugins/PLUGINS.md` (two places) and a new `## 0.16.0 - unreleased` section in `docs/updates/v0_16.md`.
