---
title: The docs say it
status: done
depends: [task-01-an-acp-program-keeps-its-sign-in-state.md, task-02-the-row-says-its-sign-in-state.md]
layer: docs
refs:
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - the `x-ahpd-agents` row and its operations"
  - "[code://packages/agent-acp/README.md](../../../../packages/agent-acp/README.md) - the `antigravity` row's login and verification"
  - "[code://.project/specs/agent-backends.md](../../../../.project/specs/agent-backends.md) - the login and verification requirements"
  - "[code://docs/updates/v0_17.md](../../../../docs/updates/v0_17.md) - the release notes"
---

## Objective

The docs and the spec say what `signIn` is, which events move it, and when `verify` is offered. The plan's `deferred.md` says what ahpw draws from it.

## Files

- `UPDATE: docs/plugins/PLUGINS.md` - the row's `signIn`, its moves, `verify` gated by it, `Agent.signIn`.
- `UPDATE: packages/agent-acp/README.md` - the `antigravity` row's `signedOut` words.
- `UPDATE: .project/specs/agent-backends.md` - the sign-in state requirement.
- `UPDATE: docs/updates/v0_17.md` - the release notes, if v0.17 is still the next release.
- `CREATE: .project/plans/acp/20261208-0321-an-agent-says-its-sign-in-state/deferred.md` - what ahpw reads and draws.

## Steps

1. Describe `signIn` and its moves in `PLUGINS.md`, and say `verify` waits on it.
2. Say the `antigravity` row's `signedOut` words in the agent-acp README.
3. Add the sign-in state requirement to the spec.
4. Add the release notes.
5. Write `deferred.md` with the shape ahpw reads.

## Validation

- `node ~/.claude/skills/do-spec/scripts/lint-prose.mjs` passes on the plan folder, or I keep each finding on purpose.
- Each link in the changed docs resolves.

## Resume

Done 2026-12-08. The release notes are in `docs/updates/v0_17.md`, since 0.17.0 is still unreleased. `PLUGINS.md` gained a paragraph and a table of the moves after the alerts, and the operations paragraph says `verify` waits on `signIn`. The paragraph keeps the file's hard wrap where it already had one. `Agent.signIn` is named in the `signIn` paragraph, since `PLUGINS.md` documents no other `Agent` hook of the channel by name.
