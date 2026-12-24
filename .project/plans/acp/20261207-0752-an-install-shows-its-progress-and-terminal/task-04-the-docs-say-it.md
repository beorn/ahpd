---
title: The docs say it
status: done
depends: [task-01-a-terminal-ends-its-whole-tree.md, task-02-a-host-terminal-belongs-to-who-asked.md, task-03-an-install-runs-in-its-own-terminal.md]
layer: docs
refs:
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - the `x-ahpd-agents` row and its `install` operation"
  - "[code://packages/agent-acp/README.md](../../../../packages/agent-acp/README.md) - a missing program and its install"
  - "[code://.project/specs/agent-backends.md](../../../../.project/specs/agent-backends.md) - the install requirement"
---

## Objective

The docs and the spec say where an install runs, what it sends while it runs, and who may see its terminal.

## Files

- `UPDATE: docs/plugins/PLUGINS.md` - the install's terminal, its frames, the row's `operation`, and the answer's new fields.
- `UPDATE: packages/agent-acp/README.md` - the install runs in a terminal the person can open.
- `UPDATE: .project/specs/agent-backends.md` - the requirement for the terminal, the frames and the owner rule.
- `UPDATE: docs/updates/v0_17.md` - the release notes, if v0.17 is still the next release; else the next one's file.

## Steps

1. Describe the install terminal, its owner rule and how long it stays in `PLUGINS.md`.
2. Describe the frames, their token and their `_meta` marks in `PLUGINS.md`.
3. Add the row's `operation` and the answer's `terminal` and `progressToken` in `PLUGINS.md`.
4. Add one paragraph to the agent-acp README.
5. Amend the spec's install requirement.
6. Add the release notes.

## Validation

- `node .agents/skills/do-spec/scripts/lint-prose.mjs` on the plan folder passes, or each finding is kept on purpose.
- Each link in the changed docs resolves.

## Resume

Done 2026-12-07. The release notes are in `docs/updates/v0_17.md`, since 0.17.0 is still unreleased. `PLUGINS.md` no longer says the install has no stdin: in a terminal a person may type into it, and only a host with no terminal store runs it without stdin.
