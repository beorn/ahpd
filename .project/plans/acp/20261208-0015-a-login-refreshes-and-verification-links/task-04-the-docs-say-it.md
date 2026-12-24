---
title: The docs say it
status: done
depends: [task-01-a-login-reads-the-agent-again.md, task-03-a-verification-shows-on-the-row.md]
layer: docs
refs:
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - the `x-ahpd-agents` row, its alerts and its operations"
  - "[code://packages/agent-acp/README.md](../../../../packages/agent-acp/README.md) - the row's login, beside which its verification goes"
  - "[code://.project/specs/agent-backends.md](../../../../.project/specs/agent-backends.md) - the login requirement, beside which the verification goes"
  - "[code://docs/updates/v0_17.md](../../../../docs/updates/v0_17.md) - the release notes"
---

## Objective

The docs and the spec say that a good login or install probes the agent. They say what the `verify` alert and operation are, who reads the link, and what the turn's error carries.

## Files

- `UPDATE: docs/plugins/PLUGINS.md` - the probe after a login or an install, `Alert.operation`, the `verify` alert, operation and command.
- `UPDATE: packages/agent-acp/README.md` - the `antigravity` row's verification, and a row's `verify` shape.
- `UPDATE: .project/specs/agent-backends.md` - the verification requirement.
- `UPDATE: docs/updates/v0_17.md` - the release notes, if v0.17 is still the next release; else the next one's file.

## Steps

1. Describe the probe after a login or an install in `PLUGINS.md`.
2. Describe `Alert.operation`, and the `verify` alert, operation, command and answer.
3. Say which row names a verification, and its shape, in the agent-acp README.
4. Add the verification requirement to the spec.
5. Add the release notes.

## Validation

- `node ~/.claude/skills/do-spec/scripts/lint-prose.mjs` on the plan folder passes, or each finding is kept on purpose.
- Each link in the changed docs resolves.

## Resume

Done 2026-12-08. The release notes are in `docs/updates/v0_17.md`, since 0.17.0 is still unreleased. `PLUGINS.md` now counts nine operations on `x-ahpd-agents`, lists `x-ahpd/agents/verify`, says what `Alert.operation` is, and lists the `login` and `verify` alerts. The spec gained two requirements, one for each half. The model source waits on task 02, and the docs say an ACP probe names no model yet.
