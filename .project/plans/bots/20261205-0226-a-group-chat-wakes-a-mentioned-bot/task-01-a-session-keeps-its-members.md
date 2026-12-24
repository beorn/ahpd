---
title: A session keeps its members
status: done
depends: []
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/host/gate.ts#L608-L620](../../../../packages/sdk/src/host/gate.ts#L608-L620) - `ownsSession`, beside which the member check goes"
  - "[code://packages/sdk/src/host/routing.ts#L251-L262](../../../../packages/sdk/src/host/routing.ts#L251-L262) - `sessionVisible`"
  - "[code://packages/sdk/src/host/actions.ts#L216](../../../../packages/sdk/src/host/actions.ts#L216) - an action in another's session"
  - "[code://packages/sdk/src/host/admission.ts#L416](../../../../packages/sdk/src/host/admission.ts#L416) - admission to another's session"
  - "[code://packages/sdk/src/types/agent.ts#L1006](../../../../packages/sdk/src/types/agent.ts#L1006) - `Agent`, which gains the declaration"
---

## Objective

A session of an agent that declares members has a `members` setting, a config key that lists people. A member sees the session and writes in it as its owner does, and only the owner changes the setting.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts:1006` - an optional `members?: true` on `Agent`, with a TSDoc comment.
- `UPDATE: packages/sdk/src/host/gate.ts:608-620` - `memberOf(session, principal)`, beside `ownsSession`.
- `UPDATE: packages/sdk/src/host/routing.ts:251-262` - show the session to a member.
- `UPDATE: packages/sdk/src/host/actions.ts:216` - let a member act as the owner does.
- `UPDATE: packages/sdk/src/host/admission.ts:416` - admit a member as the owner is admitted.
- `CREATE: packages/sdk/test/session-members.test.ts` - the cases of a member list.

## Steps

1. Add `members` as a session config key, offered only by an agent that declares members.
2. Keep the list with the session, as `user:<id>` owners, so a restart keeps it.
3. Refuse a list on a session whose agent does not declare `members`.
4. Refuse a change of the list from anybody but the owner, or an admin with `*:*`.
5. Ask `memberOf` wherever `ownsSession` decides a read or a write of the session.
6. Keep delete the owner's alone, as `disposeSession` says today.

## Validation

- `packages/sdk/test/session-members.test.ts`: a member sees and writes; a person who is no member does not.
- Cases: a member can neither change the list nor delete the session.
- A case: the host refuses a list on another agent's session.
- A case checks a restart keeps the list.
- `node tools/test-run.mjs packages/sdk` passes, and `pnpm exec tsc -p tsconfig.json --noEmit` passes.

## Resume

- **Built on 2026-12-05.** `Agent.members` declares the list, and the host offers `members` only on such an agent's sessions.
- `memberOf` in `gate.ts` finds a person in the list, and `ownsOrActsFor` in `owners.ts` asks it.
- Routing, admission, actions and a tool's `mayOpen` ask `ownsOrActsFor`, so each lets a member in.
- `ownerOrActsFor` decides who changes the list, in the action gate of `actions.ts`, with `*:*` beside it.
- `createSession` refuses a list for another agent, and `checkMembers` refuses a list of the wrong shape.
- The list is kept in the session's config row, so a restart keeps it. The session's `setConfig` judges each new list first.
- The host hands each turn's recorded sender to the backend as `TurnOptions.sender`, so a group says which member spoke.
- A non-`user:` entry, such as `bot:<slug>`, lets nobody in, and is the agent's own to read.
