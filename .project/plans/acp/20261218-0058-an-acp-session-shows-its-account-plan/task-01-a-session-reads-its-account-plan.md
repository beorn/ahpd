---
title: An ACP session reads the plan of its account
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/facts.ts#L41-L100](../../../../packages/agent-acp/src/facts.ts#L41-L100) - the program facts store, which gets the one plan"
  - "[code://packages/agent-acp/src/logins.ts#L482-L520](../../../../packages/agent-acp/src/logins.ts#L482-L520) - a login's plan for its view"
  - "[code://packages/agent-acp/src/session.ts#L278](../../../../packages/agent-acp/src/session.ts#L278) - `sessionState`"
  - "[code://packages/agent-claude/src/session/query.ts#L1106-L1130](../../../../packages/agent-claude/src/session/query.ts#L1106-L1130) - the keys and the shape to follow"
---

## Objective

An ACP session's state and each of its turns carry `quotaSnapshots` and `ahpd.account` from the one plan of its account.
A changed plan sends `session/metaChanged` from each watched session of the account, and redraws the login's view and the agent's view.

## Files

- `UPDATE: packages/agent-acp/src/facts.ts:41-100` - one plan for each account key, a set of the watched sessions of each key, and a listener for a changed plan.
- `UPDATE: packages/agent-acp/src/logins.ts:482-520` - `noted` and `measured` write into the plan of the login's key.
- `UPDATE: packages/agent-acp/src/session.ts:278` - `sessionState` puts the plan's `quotaSnapshots` and `ahpd.account` in `_meta`; `watched` adds and removes the session in its key's set.
- `UPDATE: packages/agent-acp/src/session/turn.ts` - each turn's usage `_meta` gets the plan as it was at that turn.
- `CREATE: packages/agent-acp/test/acp-account-plan.test.ts` - the cases of *Validation*.

## Steps

1. Add `accountKeyOf` to `facts.ts`: the login's connector and fingerprint, or the program for its own sign-in.
2. Keep the plan of each key in `facts.ts`, and tell its listeners only when its text changed.
3. Write `noted`, `measured` and `noteUsage` into the plan of their key.
4. Add the plan's `quotaSnapshots` and `ahpd.account` to `_meta` in `sessionState`.
5. Add `watched` to the session, and keep the session in its key's watched set.
6. Send `session/metaChanged` from each watched session of the key when its plan changed.
7. Add the plan to each turn's usage `_meta` in `session/turn.ts`.
8. Write the cases of *Validation*.

## Validation

- `packages/agent-acp/test/acp-account-plan.test.ts`: a session of a row with a usage command carries `quotaSnapshots` and `ahpd.account` in its state.
- The same file: a changed plan sends `session/metaChanged` from a watched session, and nothing from an unwatched one.
- The same file: an unchanged plan sends nothing.
- The same file: a program with no usage command carries no plan.
- `node tools/test-run.mjs packages/agent-acp` passes.

## Resume

