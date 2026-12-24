---
title: The docs say it
status: done
depends: [task-01-a-missing-program-is-unavailable.md, task-02-a-session-on-it-fails-at-once.md, task-03-an-acp-agent-offers-its-installer.md, task-04-a-template-signs-in-with-its-key.md]
layer: docs
refs:
  - "[code://docs/plugins/PLUGINS.md#L2109-L2152](../../../../docs/plugins/PLUGINS.md#L2109-L2152) - the `x-ahpd-agents` row, its states and its alerts"
  - "[code://docs/updates/v0_17.md#L126-L131](../../../../docs/updates/v0_17.md#L126-L131) - the ACP release notes"
  - "[code://.project/specs/agent-backends.md](../../../../.project/specs/agent-backends.md) - the agent backend spec"
---

## Objective

The docs and the spec say what a record with a missing program reads.
They say how a session on it fails, and what the install operation runs.

## Files

- `UPDATE: docs/plugins/PLUGINS.md:2109-2152` - the `unavailable` row, the `program` and `install` alerts, and the `install` operation.
- `UPDATE: packages/agent-acp/README.md` - a missing program, its sentence, and the install operation.
- `UPDATE: docs/updates/v0_17.md:126-131` - the release notes under *ACP*.
- `UPDATE: .project/specs/agent-backends.md` - the requirement for a missing program and the install operation.

## Steps

1. Add the program case to the `unavailable` row and the two alerts to the alert table in `PLUGINS.md`.
2. Describe the `install` operation, its grant, its line and its answer in `PLUGINS.md`.
3. Add a section on a missing program to the agent-acp README.
4. Add the release notes, the sign-in fix included.
5. Add the requirements to the spec.

## Validation

- `node .agents/skills/do-spec/scripts/lint-prose.mjs` on the plan folder passes.
- Each link in the changed docs resolves.

## Resume

Done 2026-12-06.
The release notes also name the new command `x-ahpd/agents/install` and the `Agent` members `installHint` and `installer`.

