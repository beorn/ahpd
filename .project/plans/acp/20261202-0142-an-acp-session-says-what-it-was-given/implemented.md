---
title: An ACP session says what it was given - implemented
date: 2026-12-02
refs:
  - git://419beb2e5e09328d80545da2a459f79a21f08c42
  - "[code://packages/agent-acp/src/session/opening.ts](../../../../packages/agent-acp/src/session/opening.ts)"
  - "[code://packages/agent-acp/src/session.ts](../../../../packages/agent-acp/src/session.ts)"
---

A client now sees on an ACP session's state what the session got at its start.
It sees the `_meta` of the answer that opened the conversation.
It sees whether the host's tools were offered and why not, and how many updates agent-acp dropped.
The host log says each reason the host's tools were left out.

## What was built

- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts) - keeps the opening answer's `_meta`, records the host tools answer, and logs each reason `serversFor` leaves the tools out.
- [`code://packages/agent-acp/src/session/context.ts`](../../../../packages/agent-acp/src/session/context.ts) - holds the kept `_meta`, the host tools answer and the drop count.
- [`code://packages/agent-acp/src/session/handlers.ts`](../../../../packages/agent-acp/src/session/handlers.ts) - counts an update for another ACP session id.
- [`code://packages/agent-acp/src/session.ts`](../../../../packages/agent-acp/src/session.ts) - `sessionState()` lays `ahpd.hostTools` and `ahpd.droppedUpdates` on `_meta`, and each change sends `session/metaChanged`.
- [`code://packages/agent-acp/test/agent-acp-session-meta.test.ts`](../../../../packages/agent-acp/test/agent-acp-session-meta.test.ts) - the cases for all three keys.

## Verified

- `agent-acp-session-meta.test.ts` covers the opening `_meta`, each `ahpd.hostTools` reason and the drop count, against the fixture server `acp-server.mjs`.
- The PR body states no suite counts.

## Departures from the plan

- none.

## Left for later

- Nothing the plan named was left out.
