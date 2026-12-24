---
title: The docs say it
status: done
depends: [task-01-the-row-declares-its-usage-read.md, task-02-the-probe-reads-initialize.md, task-03-the-agent-view-shows-the-program.md]
layer: docs
refs:
  - "[code://packages/agent-acp/README.md](../../../../packages/agent-acp/README.md) - the `antigravity` row's reads"
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - the engine's view capability"
  - "[code://.project/specs/agent-backends.md](../../../../.project/specs/agent-backends.md) - the ACP requirements"
  - "[code://docs/updates/v0_17.md](../../../../docs/updates/v0_17.md) - the release notes"
---

## Objective

The docs and the spec say what the initialize read keeps and when the reads run.
They say how a row declares its usage read, and what the agent's view shows.

## Files

- `UPDATE: packages/agent-acp/README.md` - the initialize read, the `usage` declaration, and the agent's view.
- `UPDATE: docs/plugins/PLUGINS.md` - the engine's view capability, if it names its title.
- `UPDATE: .project/specs/agent-backends.md` - a scenario for the initialize read and the view.
- `UPDATE: docs/updates/v0_17.md` - the release notes, if v0.17 is still the next release.
- `CREATE: .project/plans/acp/20261208-0526-an-agent-shows-what-initialize-says/deferred.md` - what waits, if anything.

## Steps

1. Describe the initialize read, its limits and when it runs in the agent-acp README.
2. Describe the row's `usage` declaration beside `models` in the README.
3. Describe the agent's view and its data in the README.
4. Correct the view capability in `PLUGINS.md` where it quotes it.
5. Add the scenario to the spec.
6. Add the release notes.
7. Write `deferred.md` only for what waits.

## Validation

- `node ~/.claude/skills/do-spec/scripts/lint-prose.mjs` passes on the plan folder, or I keep each finding on purpose.
- Each link in the changed docs resolves.

## Resume

Done 2026-12-08. The README holds three paragraphs after the model reader's: the initialize read, the `usage` declaration, and the view with its refresh rule. `PLUGINS.md` is unchanged: its only "Plan usage" is the Claude engine's example, which names no ACP view. The spec gained the scenario "An ACP agent's view says what its program is". The release notes are in `docs/updates/v0_17.md`, since 0.17.0 is still unreleased. `deferred.md` says ahpw needs no change, and lists what waits.
