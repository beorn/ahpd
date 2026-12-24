---
title: A Codex session shows its quota and its account - implemented
date: 2026-12-18
refs:
  - git://feat/codex-quota-status - the branch that builds both tasks
  - "[code://packages/agent-acp/src/codex.ts](../../../../packages/agent-acp/src/codex.ts)"
  - "[code://packages/agent-acp/src/connection.ts](../../../../packages/agent-acp/src/connection.ts)"
  - "[code://packages/agent-acp/src/session/logins.ts](../../../../packages/agent-acp/src/session/logins.ts)"
  - "[code://packages/agent-acp/src/session/opening.ts](../../../../packages/agent-acp/src/session/opening.ts)"
---

A Codex session now shows the account's rate-limit windows and its monthly spend cap in `quotaSnapshots`.
It does so for a login and for the daemon user's own sign-in.
It reads the account from the current `auth/status` report, and an older Codex still reports it with `_auth/status_update`.

## What was built

- [`code://packages/agent-acp/src/codex.ts`](../../../../packages/agent-acp/src/codex.ts) - the four method names, `codexAccountOf` and `codexSnapshotsOf`.
- [`code://packages/agent-acp/src/connection.ts`](../../../../packages/agent-acp/src/connection.ts) - sends `auth/status` and `quota/status` after `initialize` when advertised, reads both updates, and drops a legacy report once a current one arrived.
- [`code://packages/agent-acp/src/types.ts`](../../../../packages/agent-acp/src/types.ts) - the `quota` handler.
- [`code://packages/agent-acp/src/session/logins.ts`](../../../../packages/agent-acp/src/session/logins.ts) - `noteLoginSnapshots`, which keeps the windows on the login or on the row's program.
- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts) - hands the `quota` handler to the connection.
- [`code://packages/agent-acp/test/fixtures/acp-server.mjs`](../../../../packages/agent-acp/test/fixtures/acp-server.mjs) - the `--codex-auth` and `--codex-quota` flags.

## Verified

- `packages/agent-acp/test/agent-acp-account.test.ts` (17 tests) - each `auth/status` state, an update, the legacy fallback, a failed read, and no request without the capability.
- `packages/agent-acp/test/acp-account-plan.test.ts` (13 tests) - a read, an update, an empty pool list, a failed read, no capability, and a login's view.
- `node tools/test-run.mjs packages/agent-acp`: 51 files pass once `node tools/schema.mjs` has run in the worktree.
- `pnpm typecheck` passes.
- No Codex is installed here, so no live run was made.

## Departures from the plan

- Task 02 step 5 - `onSnapshots` in `session.ts` keeps its own routing. It reads the live options, and `noteLoginSnapshots` reads the session's options, as `noteLoginAccount` does.
- The `credits` pool's `balance` meter is left out, because no `QuotaSnapshot` field holds a credit balance.

## Left for later

- Goose and omp usage - see [deferred.md](deferred.md).
