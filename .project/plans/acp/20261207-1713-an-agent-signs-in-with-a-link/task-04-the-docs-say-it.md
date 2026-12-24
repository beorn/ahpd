---
title: The docs say it
status: done
depends: [task-01-a-terminal-hides-a-typed-secret.md, task-02-the-antigravity-row-names-its-login.md, task-03-an-agent-signs-in-with-a-link.md]
layer: docs
refs:
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - the `x-ahpd-agents` row and its operations"
  - "[code://packages/agent-acp/README.md](../../../../packages/agent-acp/README.md) - a missing program and its install, beside which the login goes"
  - "[code://.project/specs/agent-backends.md](../../../../.project/specs/agent-backends.md) - the install requirement, beside which the login requirement goes"
  - "[code://docs/updates/v0_17.md](../../../../docs/updates/v0_17.md) - the release notes"
---

## Objective

The docs and the spec say what Log in runs, what it answers, how the code is sent and who may send it, and what the kept output holds.

## Files

- `UPDATE: docs/plugins/PLUGINS.md` - `login` and `loginCode`, their commands, the answer, the frames and the owner rule.
- `UPDATE: packages/agent-acp/README.md` - the `antigravity` row's login, and a row's `login` shape.
- `UPDATE: .project/specs/agent-backends.md` - the login requirement.
- `UPDATE: docs/updates/v0_17.md` - the release notes, if v0.17 is still the next release; else the next one's file.

## Steps

1. Describe `login` and `loginCode` in `PLUGINS.md`, with the answer, the frames and the owner rule.
2. Say which row names a login, and its shape, in the agent-acp README.
3. Add the login requirement to the spec.
4. Add the release notes.

## Validation

- `node .agents/skills/do-spec/scripts/lint-prose.mjs` on the plan folder passes, or each finding is kept on purpose.
- Each link in the changed docs resolves.

## Resume

Done 2026-12-07. The release notes are in `docs/updates/v0_17.md`, since 0.17.0 is still unreleased. `PLUGINS.md` now counts eight operations and nine commands on `x-ahpd-agents`. The agent-acp README says which row names a sign-in and its shape. `deferred.md` was written with the plan, and nothing was added to it.
