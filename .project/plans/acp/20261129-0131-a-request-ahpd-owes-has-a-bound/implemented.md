---
title: A request ahpd owes has a bound - implemented
date: 2026-11-29
refs:
  - git://f5f5fd99d - beorn's fork: the race, the error, the option names and the test cases this copies
  - "[code://packages/agent-acp/src/connection.ts](../../../../packages/agent-acp/src/connection.ts)"
  - "[code://packages/agent-acp/src/session/handlers.ts](../../../../packages/agent-acp/src/session/handlers.ts)"
---

A record can bound how long a request the ACP server sends ahpd stays unanswered. At the bound the server gets an error that names the method and the wait, and the agent goes on. A permission or a question shown to a person leaves the chat when it expires, and also when the server withdraws it. With no bound set, nothing expires.

## What was built

- [`code://packages/agent-acp/src/connection.ts`](../../../../packages/agent-acp/src/connection.ts) - `owed`, which races each request the server sends against `toolRequestBounds[method] ?? toolRequestBoundMs`. At the bound it logs one warning and answers with a `RequestError` of code -32603, with `{ method, waitedMs }` as its data. The handler gets one signal, aborted by the bound or by `$/cancel_request`. `TOOL_REQUEST_BOUND_MS` is 0, no bound.
- [`code://packages/agent-acp/src/session/handlers.ts`](../../../../packages/agent-acp/src/session/handlers.ts) - `requestPermission` takes the signal. On abort it sends `chat/toolCallConfirmed` with `approved: false`, `reason: 'denied'` and the decision source `host_policy`. It answers the server `cancelled` and moves the call as `confirm` moves a host refusal. `askElicitation` sends `chat/inputCompleted` with `cancel` on abort.
- [`code://packages/agent-acp/src/types.ts`](../../../../packages/agent-acp/src/types.ts) - `toolRequestBoundMs` and `toolRequestBounds` on `AcpOptions` and `AcpConnectionOptions`, and a `signal` on `AcpHandlers.permission`.
- [`code://packages/agent-acp/src/plugin.ts`](../../../../packages/agent-acp/src/plugin.ts) - both record fields, read as whole numbers at or above 0.
- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts) - both in `LIVE_KEYS`, and passed to `connectAcp` at the spawn. A record edit takes effect at the next spawn.
- The README's record table, and the `owed` and `owedwithdraw` modes of the test fixture.

## Verified

- `agent-acp-owed.test.ts`: 6 cases, all pass. They cover no bound, a bound, a per-method bound, an answer inside the bound, a withdrawn permission, and a question at its bound. The refusal and the removal frames pass the protocol schema checker.
- On the old source, the 4 cases of the new behaviour fail. The case with no bound and the case with an answer inside the bound pass there, because they check behaviour that does not change.
- `agent-acp-ports.test.ts`: the case of a withdrawn question now expects `chat/inputCompleted`, and it fails on the old source. `engine.test.ts` and `agent-acp-options.test.ts` fail on the old source on their pinned field lists.
- The agent-acp suite passes, and `pnpm typecheck` passes.

## Departures from the plan

- A question the server withdraws with `$/cancel_request` now leaves the chat, and the comment and the test of a withdrawn question say so. Before, the chat was told nothing. Softov chose this on 2026-11-29: "Take it off the chat" and "Yes, the same way".
- A permission the server withdraws is now taken down too. Before, the permission handler got no signal, and a withdrawn permission stayed on the chat.
- beorn's 15-minute default is 0. His "still open" log line and his last-resort clock are not here, because ahpd has no `startAnswerMs` or last resort.
- `catalog.ts` does not pass the bounds: its connections answer no request but a refused permission.

## Left for later

- `check-windows` runs in the PR.
