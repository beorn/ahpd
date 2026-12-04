---
title: A nested chat gets its own folder - implemented
date: 2026-12-02
refs:
  - git://98baad40dc777415d02209fba442fa9228dd1e82
  - "[code://packages/sdk/src/tools/session.ts](../../../../packages/sdk/src/tools/session.ts)"
  - "[code://packages/sdk/test/sessiontools.test.ts](../../../../packages/sdk/test/sessiontools.test.ts)"
---

A chat made with `create_session` and `relationship: currentSession` can now take a `workspace`.
The folder joins the session, and only the new chat works in it.

## What was built

- [`code://packages/sdk/src/tools/session.ts`](../../../../packages/sdk/src/tools/session.ts) - `create_session` takes a plain absolute `file:` URI with no query or fragment.
- [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - `ToolCall.multipleDirectories()`, which the host implements.
- [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts) - the `ToolCall` type with the new check.
- The session moves into the folder before the chat is announced.
  A folder the session did not have asks for trust first, and a chat whose move failed is cleaned up.
- The call is refused where the session's agent has no `multipleDirectories`, for a scratch folder, and with `worktree`.
- [`code://docs/sdk/TOOLS.md`](../../../../docs/sdk/TOOLS.md) and [`code://docs/updates/v0_17.md`](../../../../docs/updates/v0_17.md) describe the field.

## Verified

- `packages/sdk/test/host-tools.test.ts` and `sessiontools.test.ts` cover the folder and the refusals.
- PR #606 reports typecheck, the boundary check, and the sdk, server, bot and tasks suites passing locally.

## Departures from the plan

- none
