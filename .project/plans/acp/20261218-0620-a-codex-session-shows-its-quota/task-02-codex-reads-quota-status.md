---
title: A Codex session reads its quota status
status: done
depends: [task-01-codex-reads-auth-status.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/antigravity.ts#L163-L200](../../../../packages/agent-acp/src/antigravity.ts#L163-L200) - the parser shape to copy"
  - "[code://packages/agent-acp/src/session.ts#L286-L305](../../../../packages/agent-acp/src/session.ts#L286-L305) - `onSnapshots`, the routing to share"
  - https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/docs/account-quota.md - pools, meters and the `credits` pool
---

## Objective

A server that advertises `quota` is asked `quota/status` after `initialize`, and its `quota/status_update` replaces the windows.
The session publishes them in `quotaSnapshots`, for a login and for the daemon user's own sign-in.

## Files

- `UPDATE: packages/agent-acp/src/codex.ts` - `codexSnapshotsOf`, which reads pools and meters as `QuotaSnapshots`.
- `UPDATE: packages/agent-acp/src/types.ts:555-562` - a `quota` handler beside `account`.
- `UPDATE: packages/agent-acp/src/connection.ts:586-596` - send `quota/status` when `agentCapabilities.quota` is present, and register `quota/status_update`.
- `UPDATE: packages/agent-acp/src/session/logins.ts:190-210` - `noteLoginSnapshots`, the routing `onSnapshots` uses, shared by both.
- `UPDATE: packages/agent-acp/src/session.ts:286-305` - `onSnapshots` calls the shared routing.
- `UPDATE: packages/agent-acp/src/session/opening.ts:786-795` - hand the `quota` handler to the connection, then call `sayMeta`.
- `UPDATE: packages/agent-acp/test/acp-account-plan.test.ts` - cases for the read, the update, an empty pool list, a failed read and no capability.

## Steps

1. Write `codexSnapshotsOf` in `codex.ts` with the key and field mapping in the plan's *Answers*.
2. Add the `quota` handler to the connection handlers in `types.ts`.
3. Send `quota/status` with `{}` after `initialize` when the capability is present, and ignore a failed read.
4. Register `quota/status_update`, and pass its snapshots to the `quota` handler.
5. Move the routing of `onSnapshots` to `noteLoginSnapshots` in `session/logins.ts`, and call it from both places.
6. Hand the `quota` handler to the connection in `opening.ts`, and call `sayMeta` after it.
7. Write the test cases with a fake server.

## Validation

- `packages/agent-acp/test/acp-account-plan.test.ts`: a read fills `quotaSnapshots`, and an update replaces them.
- The same file: `{ pools: [] }` clears them, a failed read keeps them, and no capability sends no request.
- `node tools/test-run.mjs packages/agent-acp` passes.
- `pnpm exec tsc -p tsconfig.json --noEmit` passes.

## Resume

Done on 2026-12-18. See [implemented.md](implemented.md) for what departs from the steps.
