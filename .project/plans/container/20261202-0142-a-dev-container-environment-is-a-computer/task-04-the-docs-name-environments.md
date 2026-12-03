---
title: The docs name environments as computers
status: done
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

- **Done so far:** `CONTAINERS.md` says a connected environment is a computer recorded under the id Docker gave it and listed in `computer://`. It also says a `computer://` delete removes its containers, its workspace volume and its state volume. `COMPUTERS.md` says the listing holds environments and that one with no owner label is charged to the host. `00-container.md` names environments as the third recipe in *One computer, three recipes*, with its record, its owner and what a delete removes.
- **Next action:** none for this task.
- **Open questions:** none.
- **Watch out for:** the prose lint still reports the file's pre-existing long sentences, on lines 8, 30, 37, 48, 50, 51 and 74 of `00-container.md`. None is text this task wrote, and they are kept rather than rewritten, per the do-spec rule that a finding may be kept. No release note was asked for.

