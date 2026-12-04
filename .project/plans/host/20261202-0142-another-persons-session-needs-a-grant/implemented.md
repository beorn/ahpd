---
title: Another person's session needs a grant - implemented
date: 2026-12-02
refs:
  - git://441d92eb8bdb0d26e9e91b84ab279db0d0f35989 - #587
  - "[code://packages/sdk/src/access/users.ts](../../../../packages/sdk/src/access/users.ts)"
  - "[code://packages/sdk/src/host/gate.ts](../../../../packages/sdk/src/host/gate.ts)"
  - "[code://packages/sdk/src/host/admission.ts](../../../../packages/sdk/src/host/admission.ts)"
  - "[code://docs/sdk/USERS.md](../../../../docs/sdk/USERS.md)"
---

On a host with a users directory, a session that is not yours needs the `session:others` grant.
No group holds it, so a `member` does not and an admin's `*:*` does.

## What was built

- [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts) - `session:others` as a grant of its own.
- [`code://packages/sdk/src/host/gate.ts`](../../../../packages/sdk/src/host/gate.ts) and [`code://packages/sdk/src/host/admission.ts`](../../../../packages/sdk/src/host/admission.ts) - `subscribe`, `fetchTurns`, `disposeSession` and every action sent into the session's chat check the owner after the grant. So do the subscribes of `initialize` and `reconnect`.
- Own is the session's `user:<id>`, a `team:` or `project:` the caller belongs to, a plugin's own `plugin:<name>`, and the host's `root:`.
- A session with no owner record is another person's.
- The refusal is `@gate/session-others`. It says what owns the session, never who.
- `listSessions`, the `list_sessions` tool and the root `sessionAdded` and `sessionSummaryChanged` notices leave out a session the caller may not read. A `sessionRemoved` still reaches a connection that was shown the session.
- A host with no users directory, the root connection and a plugin reading its own agent's session are not held to it.
- [`code://docs/sdk/USERS.md`](../../../../docs/sdk/USERS.md), `docs/server/USERS.md` and `docs/updates/v0_17.md` name `session:others`.

## Verified

- New: `users-gate-others.test.ts` and `users-gate-tables.test.ts`.
- Changed: `owner-filter.test.ts`, `sessiontools.test.ts`, `users.test.ts` and `bot-catalogue.test.ts`.
- The sdk, server, computer and bot suites pass.

## Departures from the plan

- Review fix: a plugin's own session counted as somebody else's.
- Review fix: a removal stopped reaching its owner's client. `routing.ts` now keeps, per connection, the sessions the owner rule showed it.
- Review fix: two tests needed the new rule.

## Left for later

- none.
