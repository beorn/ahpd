---
title: A Codex session reads its auth status
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/connection.ts#L189-L210](../../../../packages/agent-acp/src/connection.ts#L189-L210) - `accountOf`, the legacy reading kept beside the new one"
  - "[code://packages/agent-acp/src/connection.ts#L471-L500](../../../../packages/agent-acp/src/connection.ts#L471-L500) - the legacy notification and its hand-over after the handshake"
  - https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/docs/auth-status.md - the `state` values and the `accounts` list
---

## Objective

A server that advertises `auth.status` is asked `auth/status` after `initialize`, and its `auth/status_update` reaches the `account` handler.
A server with only `_meta.authStatus` reports through the legacy notification as today.

## Files

- `CREATE: packages/agent-acp/src/codex.ts` - `codexAccountOf`, which reads an `auth/status` result as an `Account`.
- `UPDATE: packages/agent-acp/src/connection.ts:471-500` - register `auth/status_update`, and drop a legacy report once a current one arrived.
- `UPDATE: packages/agent-acp/src/connection.ts:586-596` - send `auth/status` when `agentCapabilities.auth.status` is present.
- `UPDATE: packages/agent-acp/test/agent-acp-account.test.ts` - cases for the current report, its update, and the legacy fallback.

## Steps

1. Write `codexAccountOf` in `codex.ts` with the mapping in the plan's *Answers*.
2. Register `auth/status_update` in `connectAcp`, and pass its account to the `account` handler.
3. Send `auth/status` with `{}` after `initialize` when the capability is present, through `heard`.
4. Ignore a failed `auth/status` read, so the session opens as before.
5. Drop a legacy `_auth/status_update` once a current report arrived on the connection.
6. Write the test cases with a fake server.

## Validation

- `packages/agent-acp/test/agent-acp-account.test.ts`: `authenticated` sets email and plan; `unauthenticated` signs out; `unknown` changes nothing; the legacy path still works.
- `node tools/test-run.mjs packages/agent-acp` passes.

## Resume

Done on 2026-12-18. `codexAccountOf` is in `codex.ts`, and the fixture has the `--codex-auth` flags.
An active entry with no email, such as an API key, reads as `unavailable`.
