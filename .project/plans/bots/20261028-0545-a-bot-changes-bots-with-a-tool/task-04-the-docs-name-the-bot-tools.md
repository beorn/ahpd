---
title: The docs name the bot tools
status: done
depends:
  - task-03-a-bots-change-is-logged.md
layer: "docs, .project"
refs:
  - "[code://docs/plugins/BOTS.md](../../../../docs/plugins/BOTS.md) - the bot plugin's page"
  - "[code://.project/specs/bots.md](../../../specs/bots.md) - the bots spec, which gains a scenario"
  - "[code://docs/updates/v0_17.md](../../../../docs/updates/v0_17.md) - the newest release notes, the form a new entry copies"
---

## Objective

The docs and the spec say what the two tools do, whose grants they need, and what the host log says of a change.

## Files

- `UPDATE: docs/plugins/BOTS.md` - a section on `bot_create` and `bot_update`.
- `UPDATE: .project/specs/bots.md` - a scenario "A bot changes a bot".
- `UPDATE: docs/updates/v0_17.md` - one line on the tools, or the next release's file where one exists.

## Steps

1. Write the tools' inputs and their two checks in `docs/plugins/BOTS.md`.
2. Say that the tools refuse a team bot, and why.
3. Add the scenario to `.project/specs/bots.md` in its WHEN and THEN form.
4. Add the release line in the newest file of `docs/updates/`.
5. Run `node .agents/skills/do-spec/scripts/lint-prose.mjs .project/specs/bots.md`.

## Validation

- `node tools/test-run.mjs packages/bot` passes, `bot-docs.test.ts` among them.
- The prose linter reports nothing on the spec.
- Read each sentence of the new section against `bottools.ts`.

## Resume

Done on 2026-12-05.

- `docs/plugins/BOTS.md` has the section *A bot that changes bots*, and its Back paragraph links it.
- `docs/plugins/PLUGINS.md` has the section *What a record's owner may do*, for `host.ownerGrants` of task 01.
- `docs/updates/v0_17.md` has one line on `ownerGrants` and one on the tools, under *Plugins*.
- `.project/specs/bots.md` has the scenario *A bot changes a bot* and a ref to `bottools.ts`.
