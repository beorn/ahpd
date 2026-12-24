---
title: The docs name the private session
status: done
depends:
  - task-04-a-finished-session-wakes-its-back.md
  - task-05-an-automation-run-wakes-the-bot.md
  - task-08-the-private-session-asks-the-owner.md
  - task-09-a-bot-names-the-tools-it-may-use.md
layer: "docs, .project"
refs:
  - "[code://docs/plugins/BOTS.md](../../../../docs/plugins/BOTS.md) - the bot plugin's page"
  - "[code://.project/specs/bots.md](../../../specs/bots.md) - the bots spec"
  - "[code://.project/plans/bots/00-bots.md](../00-bots.md) - the domain reference, whose glossary names the private session and the wake"
---

## Objective

The docs, the spec and the domain reference say what the private session is, which wakes reach it, and where the templates are.

## Files

- `UPDATE: docs/plugins/BOTS.md` - the private session, the two wakes and the templates.
- `UPDATE: .project/specs/bots.md` - scenarios "A bot's private session", "A finished session wakes its Back" and "An automation wakes a bot".
- `UPDATE: .project/plans/bots/00-bots.md` - the runtime path and the known gaps.
- `UPDATE: docs/updates/v0_17.md` - one line, or the next release's file where one exists.

## Steps

1. Write the private session, its row, and how its approvals reach the bot's owner in `docs/plugins/BOTS.md`.
2. Write the bot's `tools` list and its default.
3. Write each template's words and where a person edits it.
4. Add the three scenarios to the spec.
5. Remove the private session's line from the domain's *Known gaps*.
6. Run the prose linter on the spec and the domain reference.

## Validation

- `node tools/test-run.mjs packages/bot` passes, `bot-docs.test.ts` among them.
- The prose linter reports nothing on the two `.project` files.

## Resume

- `docs/plugins/BOTS.md` has *A bot's private session*, *The wake templates*, the `tools` row, and the mode and tool lines changed.
- `docs/plugins/PLUGINS.md` says how a plugin names `ahpd.actsFor` and reads it back, and `docs/sdk/AGENT.md` has `runsIn`.
- `.project/specs/bots.md` has the three scenarios this task names, and two more: *A bot names its tools* and *The wake templates*.
- `.project/plans/bots/00-bots.md` has the private session's runtime path, and its known gap is gone.
- `docs/updates/v0_17.md` has one line for each change, under *Plugins*. The anchors use the VitePress spelling, `a-bot-s-private-session`.

