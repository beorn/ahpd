---
title: An agent says its sign-in state - implemented
date: 2026-12-09
refs:
  - git://c3d2112d2 - the merge of #713
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts) - `signIn` on the row, and `verify` gated by it"
  - "[code://packages/agent-acp/src/verification.ts](../../../../packages/agent-acp/src/verification.ts) - the state kept per program and the moves a read makes"
---

An agent's row whose shipped row names a login now says `signIn`: `required`, `verify` or `ready`, or nothing before anything is known. A client can offer one main action. `verify` is offered only while the state is `verify`, and a login's end moves the state.

## What was built

- [`code://packages/sdk/src/types/agent.ts#L1341`](../../../../packages/sdk/src/types/agent.ts#L1341) - `Agent.signIn`, beside `loginer` and `verifier`.
- [`code://packages/sdk/src/types/agent.ts#L1647-L1661`](../../../../packages/sdk/src/types/agent.ts#L1647-L1661) - `AgentSignInState` and `AgentSignIn`, whose `note(state)` moves it.
- [`code://packages/sdk/src/types/agent.ts#L1626-L1645`](../../../../packages/sdk/src/types/agent.ts#L1626-L1645) - `AgentVerificationShape.signedOut`, the words a signed-out read holds.
- [`code://packages/agent-acp/src/verification.ts#L46-L66`](../../../../packages/agent-acp/src/verification.ts#L46-L66) - `watchSignIn`, `signInStateOf`, `noteSignIn` and `verificationWaits` over one state per program.
- [`code://packages/agent-acp/src/verification.ts#L151-L221`](../../../../packages/agent-acp/src/verification.ts#L151-L221) - a read notes `verify` for a link, `ready` for an exit 0, `required` for the row's `signedOut` words, and `ready` for any other exit.
- [`code://packages/agent-acp/src/agent.ts#L292-L298`](../../../../packages/agent-acp/src/agent.ts#L292-L298) - `signIn` answers the program's state and notes what the channel says.
- [`code://packages/agent-acp/src/session/turn.ts#L114-L125`](../../../../packages/agent-acp/src/session/turn.ts#L114-L125) - a completed turn on no connector notes `ready`, and an auth failure notes `required`.
- [`code://packages/agent-acp/src/session/common.ts#L15`](../../../../packages/agent-acp/src/session/common.ts#L15) - `SignInRefused`, which a refused `authenticate` throws and a turn reads as an auth failure.
- [`code://packages/agent-acp/src/session/opening.ts#L653`](../../../../packages/agent-acp/src/session/opening.ts#L653) - a refused `authenticate` throws that error.
- [`code://packages/sdk/src/agents/channel.ts#L611-L617`](../../../../packages/sdk/src/agents/channel.ts#L611-L617) - `signInOf` takes `verify` from the channel's own alert-gated state and asks the agent only for `required` and `ready`.
- [`code://packages/sdk/src/agents/channel.ts#L757-L771`](../../../../packages/sdk/src/agents/channel.ts#L757-L771) - `verify` is offered only while `signIn` is `verify`; `login` stays as #708 offered it.
- [`code://packages/sdk/src/agents/channel.ts#L811-L820`](../../../../packages/sdk/src/agents/channel.ts#L811-L820) - the row carries `signIn` only when `signInOf` answers one.
- [`code://packages/sdk/src/agents/channel.ts#L1949-L1958`](../../../../packages/sdk/src/agents/channel.ts#L1949-L1958) - a login that exits 0 notes `ready`, and a failure notes `required`.
- [`code://packages/agent-acp/src/presets.ts#L396`](../../../../packages/agent-acp/src/presets.ts#L396) - the `antigravity` row's verification names `signedOut: 'please sign in'`.
- `docs/plugins/PLUGINS.md`, `packages/agent-acp/README.md` and `docs/updates/v0_17.md` - `signIn`, its moves, and `verify` waiting on it.

## Verified

- Accepted as built by Softov on 2026-12-09.
- PR #713, merged 2026-12-08; all 18 CI checks passed.
- `packages/agent-acp/test/agent-acp-sign-in-state.test.ts`, 12 cases: no state before a read, the four read moves, the probe, a turn's `auth_required`, a completed turn, a refused `authenticate`, a connector, `note` and a row with no login.
- `packages/sdk/test/agents-sign-in.test.ts`, 8 cases: the row before any event, the login's two ends, a pending verification, the alert leading the agent's own state, the row sent again, a row with no login and no other new key.

## Departures from the plan

- The test file is `agent-acp-sign-in-state.test.ts`, since `agent-acp-signin.test.ts` already holds the `authenticate` cases.
- `SignInRefused` lives in `session/common.ts`, which `opening.ts` and `turn.ts` both import.
- `watchVerification` is now `watchSignIn`, since it hears every move of the state; `forgetVerifications` keeps its name for the tests that call it.
- `signInOf` takes `verify` from the channel's own `verifying` and asks the agent only for `required` and `ready`, so the row's `signIn` and its `verify` operation stay one fact.
- `noteSignIn` is asked of the agent only while `loginerOf` answers, so a row with no login is never noted.
- A read's exit is told from a spawn failure, a full buffer and the limit's signal by its numeric code.
- The verification test's `SHAPE` gained `signedOut`, so its row case still matches the `antigravity` row.
- The connector and refused-`authenticate` cases were each checked to fail with their rule off.

## Left for later

- ahpw draws the main action and "Sign in again" from `signIn`; see [deferred.md](deferred.md).
- A sign-in state for an `acp-login` connector's own profile, and a state kept across a restart, wait; see [deferred.md](deferred.md).
