---
title: A client sees a newer ahpd
domain: daemon
status: built
priority: high
created: 2026-12-15
revalidated: 2026-12-15
requires: []
changes:
  - specs/daemon.md
refs:
  - "[code://packages/server/src/update.ts](../../../../packages/server/src/update.ts) - `readUpdate`, `newer` and the file the background check writes"
  - "[code://packages/server/src/commands/update.ts](../../../../packages/server/src/commands/update.ts) - `updateMethod` and `versionMethod`"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts) - the daemon's own methods"
  - "[code://packages/sdk/src/access/me.ts](../../../../packages/sdk/src/access/me.ts) - `x-ahpd/me`, a method every caller is let into"
---

## Goal

A client shows that a newer ahpd is out, and how to take it.
Any connection may ask `x-ahpd/version`, and only the host's own connection is offered the update.
ahpw shows it on the host page in its own plan, `hosts/20261215-0350-a-host-says-a-newer-ahpd-is-out` in the ahpw repository.

## Reconnaissance

### Runtime path

- The daemon asks npm every six hours and writes `update.json`.
- Only `run`, `start`, `status`, `service` and `ahpd doctor` read that file, so no client saw a newer version.
- `x-ahpd/update` with `check` asks npm, and refuses every connection but the host's own.

### Gaps

- A person in a client had no way to learn that a newer ahpd was out, or what to run.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A client shows a newer ahpd in this release | Softov, 2026-12-15: "I need this onto this release... otherwise user don't know how to update the system because it does not show." | 01 |
| A new method `x-ahpd/version` that every caller is let into, read from the file | (defaulted: it says nothing a caller could not learn from `initialize` and npm) | 01 |
| `mayUpdate` says whether this connection may send `x-ahpd/update` | (defaulted: the same owner test `updateMethod` runs) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - x-ahpd/version answers every caller](task-01-x-ahpd-version-answers-every-caller.md) | done | - |

## Risks and tradeoffs

- The answer is up to six hours old, as the CLI's update line is.
- A daemon in a container is updated by its image, and `x-ahpd/update` with `check` says so as `why`.

## Resume state

- **Done so far:** task 01, 2026-12-15, merged in #745 for 0.17.0-rc.3.
- **Next action:** none, the plan is built.
- **Open questions:** none.
