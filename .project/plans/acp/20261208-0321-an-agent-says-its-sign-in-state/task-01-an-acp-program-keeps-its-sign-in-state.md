---
title: An ACP program keeps its sign-in state
status: done
depends: []
layer: sdk types, agent-acp
refs:
  - "[code://packages/agent-acp/src/verification.ts](../../../../packages/agent-acp/src/verification.ts) - the verification per program, which becomes one state per program"
  - "[code://packages/agent-acp/src/agent.ts#L208-L250](../../../../packages/agent-acp/src/agent.ts#L208-L250) - the probe's read and `verifier`, beside which `signIn` goes"
  - "[code://packages/agent-acp/src/session/turn.ts#L375-L448](../../../../packages/agent-acp/src/session/turn.ts#L375-L448) - `endTurn`, where a turn's auth failure is noted"
  - "[code://packages/agent-acp/src/session/opening.ts#L639-L654](../../../../packages/agent-acp/src/session/opening.ts#L639-L654) - a refused `authenticate`, which gains a mark"
  - "[code://packages/agent-acp/src/presets.ts#L357-L364](../../../../packages/agent-acp/src/presets.ts#L357-L364) - the `antigravity` row's `verify`, which names its signed-out words"
  - "[code://packages/sdk/src/types/agent.ts#L1597-L1633](../../../../packages/sdk/src/types/agent.ts#L1597-L1633) - the verification types, beside which the sign-in types go"
---

## Objective

agent-acp keeps each program's sign-in state, `required`, `verify` or `ready`, and moves it at each read, login note and turn, as the plan's *Answers* say. An agent whose row names a login answers it through `Agent.signIn()`.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts` - `AgentSignInState`, `AgentSignIn`, `Agent.signIn`, and `AgentVerificationShape.signedOut`.
- `UPDATE: packages/sdk/src/types/index.ts` - exports the new types.
- `UPDATE: packages/agent-acp/src/verification.ts` - one state per program in place of the waiting set; the read's moves.
- `UPDATE: packages/agent-acp/src/agent.ts` - `signIn`, and `probeChanged` for a row with a login.
- `UPDATE: packages/agent-acp/src/session/turn.ts` - a turn's auth failure notes `required`, a completed turn `ready`.
- `UPDATE: packages/agent-acp/src/session/opening.ts` - a refused `authenticate` throws an error a turn can tell apart.
- `UPDATE: packages/agent-acp/src/session/common.ts` - `SignInRefused`, the error both files share.
- `UPDATE: packages/agent-acp/src/presets.ts` - the `antigravity` row's `verify` names `signedOut`.
- `UPDATE: packages/agent-acp/test/agent-acp-verification.test.ts` - the fake reads a signed-out answer too.
- `CREATE: packages/agent-acp/test/agent-acp-sign-in-state.test.ts` - the bridge's cases for each move.

## Steps

1. Add `AgentSignInState`, `AgentSignIn { state, note(state) }` and `Agent.signIn()` to the sdk types.
2. Add `signedOut?: string` to `AgentVerificationShape`.
3. Replace the waiting set in `verification.ts` with a map from program to state.
4. Keep `verificationWaits` and `noteVerification` working over the map.
5. Make a read note `verify` for a link, `ready` for an exit 0, and `required` for the signed-out words.
6. Make a read with any other exit note `ready`.
7. Keep the state for a read that could not run or ran out of time.
8. Keep the state for a read with verification words and no link.
9. Answer `signIn()` in `agent.ts` when the row names a login and the program exists.
10. Fire `probeChanged` for a row with a login or a verification when its program's state moves.
11. Note `required` in `endTurn` for a turn on no connector that fails on auth, as the plan's *Answers* say.
12. Note `ready` for a completed turn on no connector; keep #712's clear for a connector turn.
13. Mark a refused `authenticate` with an error class of its own, and read it in the turn's catch.
14. Name `signedOut: 'please sign in'` on the `antigravity` row's `verify`.
15. Write the cases in *Validation*, with a fake program, never `agy`.

## Validation

- `packages/agent-acp/test/agent-acp-sign-in-state.test.ts` holds these cases:
  - a row with a login answers no state before any read;
  - a read that finds a link says `verify`, and the verifier says it pending;
  - a read that exits 0 says `ready`, and clears the verification;
  - a read that says "please sign in" says `required`;
  - a read that exits 1 with neither says `ready`, and a read that could not run moves nothing;
  - the probe runs the read, so a check with no failure says `ready`;
  - a turn answered with ACP `auth_required` says `required`, and a completed turn says `ready`;
  - a turn whose server refuses `authenticate` says `required`;
  - a turn on a connector moves nothing;
  - `note` moves the state and calls the `probeChanged` listener;
  - a row with no login answers no `signIn`.
- `node tools/test-run.mjs packages/agent-acp` passes.

## Resume

Done 2026-12-08. Departures and findings:

- The test file is `agent-acp-sign-in-state.test.ts`, since `agent-acp-signin.test.ts` already holds the `authenticate` cases.
- `SignInRefused` lives in `session/common.ts`, which `opening.ts` and `turn.ts` both import.
- `watchVerification` is now `watchSignIn`, since it hears every move of the state; `forgetVerifications` keeps its name for the tests that call it.
- A read's exit is told from a spawn failure, a full buffer and the limit's signal by its numeric code, as `execFile` reports them.
- The verification test's `SHAPE` gained `signedOut`, so its row case still matches the `antigravity` row.
- The connector case and the refused `authenticate` case were each checked to fail with their rule turned off.
