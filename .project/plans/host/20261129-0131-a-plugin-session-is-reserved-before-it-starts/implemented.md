---
title: A plugin session is reserved before it starts - implemented
date: 2026-12-11
refs:
  - git://708883c46 - the merge of #671
  - "[code://packages/sdk/src/host/automations.ts](../../../../packages/sdk/src/host/automations.ts) - `beginSession`, `resumeReserved` and `beginPluginSession`"
  - "[code://packages/sdk/src/sessions/sessions.ts](../../../../packages/sdk/src/sessions/sessions.ts) - `creation`, `setCreation` and `commit` in both stores"
---

A session a plugin starts is now reserved on disk before anything is made. The host waits for the plugin's `named`, and a rejection stops the start before any backend runs. After a crash, the owner finishes the same session under the same URI with `startSession({ owner, resume })`. A first prompt that may have gone is never sent again.

## What was built

- [`code://packages/sdk/src/types/sessions.ts#L16-L23`](../../../../packages/sdk/src/types/sessions.ts#L16-L23) - `SessionCreation`: the phase, the first prompt's state and the request.
- [`code://packages/sdk/src/types/sessions.ts#L311-L322`](../../../../packages/sdk/src/types/sessions.ts#L311-L322) - `creation`, `setCreation` and `commit` on `SessionStore`.
- [`code://packages/sdk/src/sessions/sessions.ts#L1257-L1270`](../../../../packages/sdk/src/sessions/sessions.ts#L1257-L1270) - `fileSessions` writes one row on `commit`, and rejects on a damaged id.
- [`code://packages/sdk/src/host/automations.ts#L882`](../../../../packages/sdk/src/host/automations.ts#L882) - `beginSession` commits the `reserved` row before `named`, awaits it, then moves the phases.
- [`code://packages/sdk/src/host/automations.ts#L1308-L1352`](../../../../packages/sdk/src/host/automations.ts#L1308-L1352) - `resumeReserved` waits behind the first start, refuses a stranger and an unknown URI alike, and sends the first prompt only when it is `pending`.
- [`code://packages/sdk/src/host/automations.ts#L1386-L1403`](../../../../packages/sdk/src/host/automations.ts#L1386-L1403) - `beginPluginSession`, the road every plugin start takes.
- [`code://packages/sdk/src/types/plugin.ts#L110-L116`](../../../../packages/sdk/src/types/plugin.ts#L110-L116) - `resume` on a plugin's start, and `named` may answer a promise.
- `docs/plugins/PLUGINS.md`, `docs/sdk/AHP.md` and `docs/updates/v0_17.md` - the reservation, the resume and the three store methods.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #671, merged 2026-12-03; all 18 CI checks passed, `check-windows` among them.
- `packages/sdk/test/plugin-start-session.test.ts`, 18 cases, 10 of them new: a rejecting `named` and a crash before the first prompt.
  They also cover a resume by its owner and one by anyone else.
- `packages/sdk/test/sessions.test.ts`, 5 new cases: the creation kept, a bad creation marked damaged, and a refused commit.
- `packages/sdk/test/plugin-session-owner.test.ts`, 1 new case.

## Departures from the plan

- beorn's patches no longer applied to main, so the reservations were ported by hand onto #473's damaged-row design rather than taken from `674a2e99a`.
- `lifecycle.ts` keeps a reserved row when the backend fails, and reuses its default chat on a resume.

## Left for later

- none
