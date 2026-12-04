---
title: A row whose agent is gone can be disposed - implemented
date: 2026-12-02
refs:
  - git://265226955c533b607a386ef24d92389616617246
  - "[code://packages/sdk/src/host/lifecycle.ts](../../../../packages/sdk/src/host/lifecycle.ts)"
  - "[code://packages/sdk/src/sessions/sessions.ts](../../../../packages/sdk/src/sessions/sessions.ts)"
  - "[code://packages/sdk/test/session-delete.test.ts](../../../../packages/sdk/test/session-delete.test.ts)"
---

A session whose recorded agent this host does not serve can now be disposed, when the deployment chooses it.
A disposed row stays gone.

## What was built

- [`code://packages/server/src/rootconfig.ts`](../../../../packages/server/src/rootconfig.ts) - the live daemon key `orphanSessions` (`--orphan-sessions`), `refuse` by default or `dispose`.
- [`code://packages/sdk/src/host/lifecycle.ts`](../../../../packages/sdk/src/host/lifecycle.ts) - the orphan branch of `removeSession`.
- [`code://packages/sdk/src/sessions/sessions.ts`](../../../../packages/sdk/src/sessions/sessions.ts) - the store's mark, kept in `unlisted.json` beside the rows.
- [`code://packages/sdk/src/host/catalogue.ts`](../../../../packages/sdk/src/host/catalogue.ts) - a listing skips a marked id.
- `refuse` keeps the answer `No agent for session`.
- `dispose` removes the checkpoint refs, the scratch folder and the machine's hold.
  No agent is asked to delete, so the conversation stays in the agent's own store.
  The owner check of every dispose holds.
- `disposeSession` answers `null`, as AHP's does.
- The mark covers every chat's `backendId`.
  A subscribe to a marked id is `SessionNotFound`, before any backend is asked.
- `createSession` on a marked id clears the mark.
- [`code://docs/server/CONFIGURE.md`](../../../../docs/server/CONFIGURE.md) and [`code://docs/sdk/HOST.md`](../../../../docs/sdk/HOST.md) describe the key.

## Verified

- `packages/sdk/test/session-delete.test.ts` and `sessions.test.ts` cover the orphan dispose and the mark.
- `packages/server/test/server-root-config.test.ts` covers the key.
- PR #593 reports typecheck, the boundary check, and the sdk and server suites passing locally.

## Departures from the plan

- none

## Left for later

- Unlist, which drops a row and keeps the conversation, is not built - see [deferred.md](deferred.md).
- `vscode/importSession` cannot make a session of an id the store no longer holds.
  Its clearing of the mark runs only where an import already succeeds.
  The test covers `createSession` with an imported conversation.
