---
title: The docs name environments as computers
status: todo
depends: [task-03-a-delete-removes-the-environment.md]
layer: "docs"
refs:
  - "[code://docs/plugins/CONTAINERS.md#L120](../../../../docs/plugins/CONTAINERS.md#L120) - the `connectEnvironment` row"
  - "[code://.project/plans/container/00-container.md](../00-container.md) - the domain reference"
---

## Objective

The docs and the domain reference say that an environment is a computer, who it is charged to, and what a delete removes.

## Files

- `UPDATE: docs/plugins/CONTAINERS.md` - an environment is listed as a computer, and a delete removes its volumes.
- `UPDATE: docs/plugins/COMPUTERS.md` - the listing holds environments, and one with no owner label is charged to the host.
- `UPDATE: .project/plans/container/00-container.md` - *One computer, two recipes* names environments as a third.

## Steps

1. Add to `CONTAINERS.md` that a connected environment is a `computer://` machine.
2. Say there that a `computer://` delete removes the containers and the workspace and state volumes.
3. Say in `COMPUTERS.md` that the host pays for an environment with no owner label.
4. Add environments to *One computer, two recipes* in `00-container.md`.

## Validation

- `node /home/softov/.claude/skills/do-spec/scripts/lint-prose.mjs .project/plans/container/00-container.md` passes.
- Every link in the changed docs resolves.

## Resume

