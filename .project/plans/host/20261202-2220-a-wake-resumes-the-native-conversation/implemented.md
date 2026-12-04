---
title: A wake resumes the native conversation - implemented
date: 2026-12-02
refs:
  - git://f968265f84fff5da5484e61b61397810da852450
  - "[code://packages/sdk/src/host/chatrecord.ts](../../../../packages/sdk/src/host/chatrecord.ts)"
  - "[code://packages/sdk/src/host/spawn.ts](../../../../packages/sdk/src/host/spawn.ts)"
  - "[code://packages/agent-acp/src/session/opening.ts](../../../../packages/agent-acp/src/session/opening.ts)"
---

A session on a backend that names its own conversation, such as an ACP server, now wakes into that conversation after a restart.

## What was built

- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - spawn passes the chat id unchanged, so a record keeps the native id it holds.
- [`code://packages/sdk/src/host/chatrecord.ts`](../../../../packages/sdk/src/host/chatrecord.ts) - a new row alone starts with the host session id.
- [`code://packages/sdk/src/host/chatrecord.ts`](../../../../packages/sdk/src/host/chatrecord.ts) - the backend's own id is written at the handshake and at every turn end, `chat/error` included.
- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts) - a record holds the host session id, and the server answers -32002 for it.
- The agent then opens a new conversation, with the host's turns on screen.
- Any other missing id fails as before.
- [`code://docs/sdk/SESSIONS.md`](../../../../docs/sdk/SESSIONS.md) - the behaviour is documented.

## Verified

- `session-wake.test.ts` and `agent-acp.test.ts` cover the wake, with a fake backend whose `agentId()` differs.
- The sdk, agent-acp, agent-claude and agent-pi suites pass.

## Departures from the plan

- none.
