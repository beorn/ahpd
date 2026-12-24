---
title: A manager reaches its workers
domain: bots
status: built
priority: high
created: 2026-12-22
revalidated: 2026-12-22
requires:
  - plans/bots/20261222-0336-a-blind-bot-sees-no-other-bot/plan.md
refs:
  - "[code://packages/bot/src/managers.ts](../../../../packages/bot/src/managers.ts) - `managers`: each bot's reach with its subtree, and the manager's wake"
  - "[code://packages/bot/src/provider.ts](../../../../packages/bot/src/provider.ts) - `managerChecked` on a write, and the workers moved up on a delete"
  - "[code://packages/bot/src/plugin.ts](../../../../packages/bot/src/plugin.ts) - the `turn_end` ear that reads a turn's delegation and wakes the manager"
  - "[code://packages/bot/src/template.ts](../../../../packages/bot/src/template.ts) - `wake-worker.md`"
---

## Goal

A manager bot reaches every bot below it.
It is woken when a turn it sent into a worker ends.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
It builds on `seatReaches` of [A blind bot sees no other bot](../20261222-0336-a-blind-bot-sees-no-other-bot/plan.md), so the host needs no new rule.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A manager bot, hierarchical | Softov, 2026-12-22: "I needed a manager bot. Like Hierarchically." | 01 |
| Each worker names its manager, so the bots form a tree | Softov, 2026-12-22, chose "Worker names its manager" | 01 |
| A manager does everything a session tool does in its workers' sessions | Softov, 2026-12-22, chose "Everything" | 01 |
| A manager reaches its whole subtree | Softov, 2026-12-22, chose "The whole subtree" | 01 |
| A worker's finished turn wakes its manager, and the setting is on each worker, on by default | Softov, 2026-12-22: "configurable. default wake", then chose "On each worker" | 01 |
| The sessions a manager starts get its reach | Softov, 2026-12-22, chose "Yes, same reach" | 01 |
| A removed manager's workers move up to its own manager | Softov, 2026-12-22, chose "Move up to the next manager" | 01 |
| A worker whose `manager` a person clears is unmanaged | Softov, 2026-12-22, chose "Clear means unmanaged" | 01 |
| Only a person's write sets `manager` and `wakesManager`, and a manager has the same owner | (defaulted: a bot that set its own manager would put itself above another) | 01 |
| The wake follows a turn whose delegation names the manager's private session or one of its talks | (defaulted: the delegation is what the host writes on `send_message`) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-manager-reaches-and-is-woken](task-01-a-manager-reaches-and-is-woken.md) | done | - |

## Risks and tradeoffs

- A turn a manager's child session sent wakes no manager. - The plugin names only private sessions and talks as a bot's.
- A worker that ends many turns wakes its manager as often. - The template tells the manager to post only when there is news.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** Softov's review of the pull request.
- **Open questions:** none.
- **Watch out for:** a new way to remove a bot must move its workers up.

## Final verification checklist

- [ ] On a live daemon, a manager with two workers lists and reads both private sessions, and neither worker reads the manager's.
- [ ] On a live daemon, a manager's `send_message` to a worker wakes the manager when the worker's turn ends.
