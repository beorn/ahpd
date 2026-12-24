---
title: An ACP session shows its account plan - implemented
date: 2026-12-18
refs:
  - git://d9c67aa6f - merge commit of tasks 01 and 02 (PR #757)
  - "[code://packages/agent-acp/src/facts.ts](../../../../packages/agent-acp/src/facts.ts)"
  - "[code://packages/agent-acp/src/mapping.ts](../../../../packages/agent-acp/src/mapping.ts)"
  - "[code://packages/agent-acp/src/session.ts](../../../../packages/agent-acp/src/session.ts)"
  - "[code://packages/agent-acp/src/session/handlers.ts](../../../../packages/agent-acp/src/session/handlers.ts)"
  - "[code://packages/agent-acp/src/session/turn.ts](../../../../packages/agent-acp/src/session/turn.ts)"
  - "[code://packages/agent-acp/src/session/config.ts](../../../../packages/agent-acp/src/session/config.ts)"
---

ACP sessions now share one live account plan per login or host program across sessions, login views, and agent views.
Watched sessions emit `session/metaChanged` when plan windows, account info, context fill, or model change.
Each turn records its model, context headroom, login connector, and frozen plan snapshots.

## What was built

- [`code://packages/agent-acp/src/facts.ts`](../../../../packages/agent-acp/src/facts.ts) - shared per-account plan store, watched session tracking, 60-second read rate limit, and `usageReadMinutes` polling timer.
- [`code://packages/agent-acp/src/mapping.ts`](../../../../packages/agent-acp/src/mapping.ts) - `contextOf` (`used`, `size`, `free`) for `ahpd.context` and `quotaModelOf` for `PromptResponse._meta.quota.model_usage`.
- [`code://packages/agent-acp/src/session.ts`](../../../../packages/agent-acp/src/session.ts) - `watched(on)`, `usageMeta()` (`ahpd.model`, `ahpd.context`, `quotaSnapshots`, `ahpd.account`), and deduplicated `session/metaChanged` after open.
- [`code://packages/agent-acp/src/session/handlers.ts`](../../../../packages/agent-acp/src/session/handlers.ts) - mirrors `usage_update` into `sessionState._meta['ahpd.context']` and attaches `model` and `ahpd.connectors` to `chat/usage`.
- [`code://packages/agent-acp/src/session/turn.ts`](../../../../packages/agent-acp/src/session/turn.ts) - fills `turn.usage.model` from `_meta.quota.model_usage` or active model, `ahpd.connectors` from the login, frozen `quotaSnapshots`, and triggers rate-limited turn-end plan reads.
- [`code://packages/agent-acp/src/session/config.ts`](../../../../packages/agent-acp/src/session/config.ts) - notifies `session/metaChanged` when `values.model` changes.
- [`code://.project/research/usage-keys-of-acp-agents.md`](../../../../.project/research/usage-keys-of-acp-agents.md) - survey of all 16 shipped ACP presets at named versions against Claude's usage keys.

## Verified

- `packages/agent-acp/test/acp-account-plan.test.ts` (7 tests) - plan sharing, watched notifications, turn-end rate limit, `usageReadMinutes` timer, `acp-login` view sync, `ahpd.context` with `free`, `ahpd.model`, `_meta.quota.model_usage`, and `ahpd.connectors`.
- `packages/agent-acp/test/agent-acp-usage.test.ts` (7 tests), `agent-acp-turn.test.ts` (52 tests), `agent-acp-logins.test.ts` (11 tests), `agent-acp-antigravity.test.ts` (6 tests), `agent-acp-session-meta.test.ts` (12 tests) - all pass.
- Full workspace `./node_modules/.bin/tsc -p tsconfig.json --noEmit`, `scripts/boundary.mjs`, `scripts/sdk-range.mjs`, `tools/i18n-check.mjs`, and `tools/schema.mjs` pass.

## Departures from the plan

- Task 03 also updates `session.ts`, `session/handlers.ts`, `session/turn.ts`, and `session/config.ts` alongside `mapping.ts` so `ahpd.context`, `ahpd.model`, and `ahpd.connectors` reach both `sessionState._meta` and `turn.usage`.

## Left for later

- Vendor-specific usage RPCs and CLI parsers for Codex, Goose and omp - see [deferred.md](deferred.md).
