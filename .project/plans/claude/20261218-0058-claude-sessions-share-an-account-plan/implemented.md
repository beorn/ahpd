---
title: Claude sessions of one account share one plan - implemented
date: 2026-12-18
refs:
  - git://5d8120f3e
  - "[code://packages/agent-claude/src/session/limits.ts](../../../../packages/agent-claude/src/session/limits.ts)"
  - "[code://packages/agent-claude/src/usage.ts](../../../../packages/agent-claude/src/usage.ts)"
  - "[code://packages/agent-claude/src/views.ts](../../../../packages/agent-claude/src/views.ts)"
  - "[code://packages/agent-claude/src/logins.ts](../../../../packages/agent-claude/src/logins.ts)"
  - "[code://packages/agent-claude/src/options.ts](../../../../packages/agent-claude/src/options.ts)"
  - "[code://packages/agent-claude/src/adapter.ts](../../../../packages/agent-claude/src/adapter.ts)"
  - "[code://packages/agent-claude/src/session.ts](../../../../packages/agent-claude/src/session.ts)"
  - "[code://packages/agent-claude/test/agent-claude-account-plan.test.ts](../../../../packages/agent-claude/test/agent-claude-account-plan.test.ts)"
---

Claude sessions on one account now share one plan copy.
A login is keyed by connector and token, and the CLI's own sign-in by its resolved `CLAUDE_CONFIG_DIR`.
Watched sessions hear `session/metaChanged` when the plan moves, read once on open, and poll on `usageReadMinutes`.
Login views and agent views draw from the same plan.

## What was built

- [`code://packages/agent-claude/src/session/limits.ts`](../../../../packages/agent-claude/src/session/limits.ts) - single `plans` store by `accountKeyOf`, watched and live sets, failover movement, `readPlan`, `noteMeasured`, and per-key timers.
- [`code://packages/agent-claude/src/usage.ts`](../../../../packages/agent-claude/src/usage.ts) - extends `usageOf` to run on the CLI's own sign-in with `CLAUDE_CONFIG_DIR` when no token is passed.
- [`code://packages/agent-claude/src/views.ts`](../../../../packages/agent-claude/src/views.ts) - adds CLI own-sign-in plan and window sections to `AGENT_VIEW` for agents without configured logins.
- [`code://packages/agent-claude/src/logins.ts`](../../../../packages/agent-claude/src/logins.ts) - tracks `ownSaids` by resolved config folder and updates matching agent views via `notedOwn`.
- [`code://packages/agent-claude/src/adapter.ts`](../../../../packages/agent-claude/src/adapter.ts) - writes `measure` results into the shared plan via `noteMeasured`.
- [`code://packages/agent-claude/src/options.ts`](../../../../packages/agent-claude/src/options.ts) - declares `usageReadMinutes` (integer, minimum 0, default 0).
- [`code://packages/agent-claude/src/session.ts`](../../../../packages/agent-claude/src/session.ts) - wires `registerSession`, `watched`, and `unregisterSession` on session close.
- [`code://packages/agent-claude/README.md`](../../../../packages/agent-claude/README.md) - documents `usageReadMinutes` in the record settings table.
- [`code://packages/agent-claude/test/agent-claude-account-plan.test.ts`](../../../../packages/agent-claude/test/agent-claude-account-plan.test.ts) - verifies shared plans, watched notifications, login and agent views, one-shot reads, skip rules, and timers.

## Verified

- `packages/agent-claude/test/agent-claude-account-plan.test.ts` (5 passed), `agent-claude-limits.test.ts` (13 passed), `agent-claude-session-usage.test.ts` (7 passed), `agent-claude-views.test.ts`, `agent-claude-login-adapter.test.ts`, `agent-claude-options.test.ts`, and `agent-claude-usage-report.test.ts`.
- Full `packages/agent-claude` test suite and `tsc -p packages/agent-claude --noEmit` passed.

## Departures from the plan

- Agent view for CLI own sign-in - `AGENT_VIEW` and `OpenLogins.notedOwn` were extended so records without `logins` display the CLI's own sign-in plan.
- One-shot read skips - `readPlan` skips `usageOf` for logins without profile scopes and for known planless or API-key and cloud environments.
- Multiple agents on one account - when watched sessions on one account configure different `usageReadMinutes`, the smallest positive value runs the single shared timer.

## Left for later

- None.
