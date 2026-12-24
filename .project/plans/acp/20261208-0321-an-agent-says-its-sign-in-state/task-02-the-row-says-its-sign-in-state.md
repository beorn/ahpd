---
title: The row says its sign-in state
status: done
depends: [task-01-an-acp-program-keeps-its-sign-in-state.md]
layer: sdk
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L721-L728](../../../../packages/sdk/src/agents/channel.ts#L721-L728) - `offersOf`, where `verify` is gated by `signIn`"
  - "[code://packages/sdk/src/agents/channel.ts#L767-L785](../../../../packages/sdk/src/agents/channel.ts#L767-L785) - `row`, which gains `signIn`"
  - "[code://packages/sdk/src/agents/channel.ts#L1895-L1910](../../../../packages/sdk/src/agents/channel.ts#L1895-L1910) - the end of a login, which notes `ready` or `required`"
  - "[code://packages/sdk/test/agents-login.test.ts](../../../../packages/sdk/test/agents-login.test.ts) - the scaffold the cases copy"
---

## Objective

An agent row whose row names a login carries `signIn`, and offers `verify` only while `signIn` is `verify`. A login's end moves the state.

## Files

- `UPDATE: packages/sdk/src/agents/channel.ts` - `signInOf`, `signIn` on the row, `verify` gated by it, and the login's notes.
- `CREATE: packages/sdk/test/agents-sign-in.test.ts` - the channel's cases.

## Steps

1. Add `signInOf(record)`: `verify` while the alert stands, else the state of the agent's `signIn()`.
2. Answer nothing from `signInOf` when `loginerOf` answers nothing.
3. Put `signIn` on the row only when `signInOf` answers one.
4. Offer `verify` on a row with a login only while `signIn` is `verify`.
5. Note `ready` through the agent's `signIn()` when a login exits 0, before the check it runs.
6. Note `required` when a login fails, beside the `login` alert.
7. Write the cases in *Validation*, with a fake program and a fake `signIn`, never `agy`.

## Validation

- `packages/sdk/test/agents-sign-in.test.ts` holds these cases:
  - before any event, a row with a login carries no `signIn`, and offers `login`;
  - a login that ends well says `ready`, and keeps `login` in `operations`;
  - a login that fails says `required`, with the `login` alert;
  - a pending verification says `verify` and offers `verify`; once read verified, `ready` and no `verify`;
  - the row's `signIn` follows the `verify` alert when the agent's own state lags behind it;
  - the agent's state moving sends the row again with the new `signIn`;
  - a row with no login carries no `signIn`, and keeps `verify` while its alert stands;
  - an agent that names a login and knows no state carries no `signIn`;
  - the row has no other new key.
- `node tools/test-run.mjs packages/sdk` passes.

## Resume

Done 2026-12-08. Departures and findings:

- `signInOf` takes `verify` from the channel's own `verifying`, and reads the agent's word only for `required` and `ready`. The row's `signIn` and its `verify` operation are then one fact, whatever the agent says.
- `noteSignIn` is asked of the agent's `signIn()` only while `loginerOf` answers, so a row with no login is never noted.
- The cases are in `agents-sign-in.test.ts`. Its host keeps one terminal store for every fold, since the host refuses a fold that hands it another. The login test builds a new store on each fold, and none of its cases needs a fold to work.
- The two login notes were each checked to fail their case when removed.
