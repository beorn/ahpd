---
title: A session not yours needs others
status: done
depends: [task-01-session-others-is-a-grant.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/admission.ts#L364-L400](../../../../packages/sdk/src/host/admission.ts#L364-L400) - `admit`"
  - "[code://packages/sdk/src/host/actions.ts#L175-L200](../../../../packages/sdk/src/host/actions.ts#L175-L200) - the dispatch gate"
  - "[code://packages/sdk/src/host/gate.ts#L561-L573](../../../../packages/sdk/src/host/gate.ts#L561-L573) - `ownAgentExcused`"
  - "[code://packages/sdk/src/host/lifecycle.ts#L776-L787](../../../../packages/sdk/src/host/lifecycle.ts#L776-L787) - `mayDispose`"
  - "[code://packages/bot/src/provider.ts#L297-L304](../../../../packages/bot/src/provider.ts#L297-L304) - `mayRead`"
---

## Objective

A command or an action on a session the caller does not own needs `session:others`.
Owners are the session's `user:`, the members of its `team:` or `project:`, and anybody for a `root:` session.

## Files

- `UPDATE: packages/sdk/src/host/gate.ts:561-573` - `ownsSession(owner, principal)` beside `ownAgentExcused`, exported from the sdk.
- `UPDATE: packages/sdk/src/host/admission.ts:364-400` - `subscribe`, `fetchTurns` and `disposeSession` ask it for the session they name.
- `UPDATE: packages/sdk/src/host/actions.ts:175-200` - an action on a session or chat channel asks it.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:776-787` - `mayDispose` reads `ownsSession`.
- `UPDATE: packages/bot/src/provider.ts:297-304` - `mayRead` calls `ownsSession` for its owner part.
- `CREATE: packages/sdk/test/users-gate-others.test.ts` - the cases in *Validation*.

## Steps

1. Write `ownsSession`: true for `user:<id>`, for a `team:` or `project:` that `covers` accepts, and for `root:`.
2. Answer false for an owner that is missing or that names a person the file no longer has.
3. Skip the check on a host with no users file and on the root connection, through `heldToGrants`.
4. Skip it for a session of an agent the calling plugin registered, through `ownAgentExcused`.
5. Ask it in `admit` for `subscribe`, `fetchTurns` and `disposeSession`, after the grant check.
6. Ask it in the dispatch gate for every action on a session's or chat's channel.
7. Refuse a session command that names no session.
8. Throw `-32009` with `@gate/session-others` and the owner's kind: person, team, project or unknown.
9. Make `mayDispose` accept a team or project member, and `session:others`.
10. Call `ownsSession` from the bot plugin's `mayRead` for the owner part.

## Validation

- `users-gate-others.test.ts`: a `member` subscribing to another person's session gets `-32009` and `@gate/session-others`.
- The same for `fetchTurns`, `disposeSession` and a `chat/turnStarted` sent into that session.
- A team member opens a `team:` session; a member of another team does not.
- A session with no owner record refuses a `member` and admits an `admin`.
- A plugin's connection reads a session of its own agent with no `session:others`.
- `node tools/test-run.mjs packages/sdk/test/users-gate-others.test.ts packages/sdk/test/users-gate-sessions.test.ts packages/sdk/test/session-delete-owner.test.ts` passes.
- The bot plugin's tests pass.

## Resume
- Review fix, 2026-12-02: a plugin's own session, recorded as `plugin:<name>`, is that plugin's in `ownsSession`, so a plugin opens and reads the sessions it starts. `users.test.ts` lists `session:others` outside both groups, beside `plugin:install`.
