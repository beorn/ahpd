---
title: A dev container environment is a computer - implemented
date: 2026-12-02
refs:
  - git://6dec4f0bdf4563746e90d57895a77d85156de027
  - "[code://packages/computer/src/environments.ts](../../../../packages/computer/src/environments.ts)"
  - "[code://packages/computer/src/plugin.ts](../../../../packages/computer/src/plugin.ts)"
---

An environment that `vscode/devContainers/connectEnvironment` makes is now a computer.
It is listed in `computer://`, ahpw shows it, a session can name it, and its up time is metered.
Every client of the host sees the same environments.

## What was built

- [`code://packages/computer/src/environments.ts`](../../../../packages/computer/src/environments.ts) - records a connected environment's container as an adopted entry with its environment id and owner, and removes an environment.
- [`code://packages/computer/src/plugin.ts`](../../../../packages/computer/src/plugin.ts) - wraps the launcher's environment methods. The connect opens a stretch, and `removeEnvironment` closes it and forgets the record.
- [`code://packages/computer/src/owners.ts`](../../../../packages/computer/src/owners.ts) - the owner rules. An environment with no owner label is charged to the host.
- A `computer://` delete of an environment's machine removes its containers and volumes, and refuses another owner.
- [`docs/plugins/CONTAINERS.md`](../../../../docs/plugins/CONTAINERS.md) and [`docs/plugins/COMPUTERS.md`](../../../../docs/plugins/COMPUTERS.md) name environments.

## Verified

- New tests: `environments.test.ts` and `computer-devcontainer.test.ts`.
- The PR body states no counts.

## Departures from the plan

- none.

## Left for later

- The setting for an environment with no owner label is [an-environment-without-an-owner](../20261202-0142-an-environment-without-an-owner/plan.md). This plan builds the host default only.
