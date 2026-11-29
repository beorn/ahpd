---
title: An owed request ends at its bound
status: done
depends: []
layer: "agent-acp"
refs:
  - git://f5f5fd99d - beorn's fork: the bound in `packages/agent-acp/src/connection.ts` and its cases in `agent-acp-failure.test.ts`
  - "[code://packages/agent-acp/src/connection.ts#L358-L387](../../../../packages/agent-acp/src/connection.ts#L358-L387) - the request handlers"
---

## Objective

Each request the server sends ahpd races its bound, when the record sets one.
At the bound ahpd answers the request with an error, and the turn goes on.

## Files

- `UPDATE: packages/agent-acp/src/connection.ts:358-387` - one wrapper that races each handler against its bound.
- `UPDATE: packages/agent-acp/src/types.ts:288` - `toolRequestBoundMs` and `toolRequestBounds`.
- `UPDATE: packages/agent-acp/src/types.ts:384` - a `signal` on `AcpHandlers.permission`.
- `UPDATE: packages/agent-acp/src/types.ts:419` - both on `AcpConnectionOptions`.
- `UPDATE: packages/agent-acp/src/plugin.ts:211-225` - the two record fields, and the bounds check.
- `UPDATE: packages/agent-acp/src/session/opening.ts:57` - both in `LIVE_KEYS`.
- `UPDATE: packages/agent-acp/src/session/opening.ts:460` - both passed to `connectAcp` at the spawn.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - the question of an expired permission or elicitation is taken off the chat.
- `UPDATE: packages/agent-acp/test/agent-acp-ports.test.ts:1166` - a withdrawn question now leaves the chat.
- `UPDATE: packages/agent-acp/README.md:91` - two rows in the options table.
- `UPDATE: packages/agent-acp/test/engine.test.ts:164` - the pinned field list.
- `UPDATE: packages/agent-acp/test/agent-acp-options.test.ts:88` - the pinned field list.
- `CREATE: packages/agent-acp/test/agent-acp-owed.test.ts` - the bound on a scripted server.
- `UPDATE: packages/agent-acp/test/fixtures/acp-server.mjs` - a mode that asks a permission and waits for its answer.
- `UPDATE: docs/updates/v0_16.md` - one rc.2 line under ACP.

## Steps

1. Read `git show f5f5fd99d` in `/github/ahpd`, and copy its race and its error.
2. Add `toolRequestBoundMs`, default 0, and `toolRequestBounds`, a map from method to milliseconds.
3. Race each handler in `connection.ts` against `toolRequestBounds[method] ?? toolRequestBoundMs`, where the bound is above 0.
4. Answer an expired request with `RequestError` code -32603, its message and data naming the method and the wait.
5. Log one warning line at the expiry.
6. Take the expired question off the chat. An elicitation ends with `chat/inputCompleted` and `cancel`. A permission ends with `chat/toolCallConfirmed`, `approved: false`, as refused by the host. A request the server withdraws with `$/cancel_request` leaves the chat the same way.
7. Add both fields to the record schema, `LIVE_KEYS`, the README and the two pinned lists.
8. Write `agent-acp-owed.test.ts`.

## Validation

- `agent-acp-owed.test.ts`: with no bound, an unanswered permission is still open after a wait.
- `agent-acp-owed.test.ts`: with a bound, the server gets the error, and the turn completes.
- `agent-acp-owed.test.ts`: a per-method bound overrides `toolRequestBoundMs`.
- `agent-acp-owed.test.ts`: an answer inside the bound reaches the server, and the log has no line.
- The agent-acp suite passes through the test queue.

## Resume

Built on 2026-11-29. `owed` in `connection.ts` races each request against its bound and hands the handler one signal, aborted by the bound or by `$/cancel_request`. `handlers.ts` takes the question off the chat on that signal. See [implemented.md](implemented.md).
