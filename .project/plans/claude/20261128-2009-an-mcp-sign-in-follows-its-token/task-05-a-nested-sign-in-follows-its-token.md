---
title: A nested sign-in follows its token
status: done
depends: [task-03-an-expired-token-shows-on-the-server.md]
layer: "sdk"
refs:
  - "[code://packages/sdk/src/sessions/nested.ts#L1797-L1877](../../../../packages/sdk/src/sessions/nested.ts#L1797-L1877) - the nested `authenticated` and `expired`"
  - "[code://packages/sdk/src/host/handshake.ts#L214-L236](../../../../packages/sdk/src/host/handshake.ts#L214-L236) - `expireToken`, the clock the host inside runs too"
  - npm://@microsoft/agent-host-protocol@1.1.0 - `authenticate` carries `expiresIn`, and no message expires a token on a client's word
  - git://fc8b490fa - beorn's renewal: a targeted token reaches every chat, recorded only after the reconnect takes
  - git://e1a23f511 - beorn's expiry: `expired(resource, server)` answers whether the backend took it
  - "[code://packages/sdk/src/sessions/nested.ts#L1097-L1105](../../../../packages/sdk/src/sessions/nested.ts#L1097-L1105) - `pump`, which reads the `auth/required` the host inside sends"
---

## Objective

A Claude session that runs in a computer renews a server that has signed in.
An expired token there removes the header inside, and the server reads `authRequired` with reason `expired`.

## Files

- `UPDATE: packages/sdk/src/types/session.ts:934-954` - `authenticated` takes an optional `expiresIn` in seconds.
- `UPDATE: packages/sdk/src/host/handshake.ts:1093` - each chat gets the token's `expiresIn`.
- `UPDATE: packages/sdk/src/sessions/nested.ts:494-523` - an `expiring` map of the tokens handed inside with an expiry, with `ranOut` and `due`.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1101-1103` - an `auth/required` with reason `expired` from the host inside answers false.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1156-1163` - a server inside that reads `expired` answers true.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1320-1321` - a new host inside answers false for each waiting expiry and clears `expiring`.
- `UPDATE: packages/sdk/src/sessions/nested.ts:1797-1877` - `authenticated` takes a targeted token for any server and sends `expiresIn`; `expired` waits for the answer.
- `UPDATE: packages/sdk/test/nested-proxy.test.ts:309-313` - `scriptedAgent` takes `expiry: false`, a backend with no `expired`.
- `UPDATE: packages/sdk/test/nested-proxy.test.ts:652-770` - a renewal, two expiries, a token with no expiry, and a backend inside with no `expired`.
- `UPDATE: packages/sdk/test/authenticate-target.test.ts:230` - the host gives a chat the token's `expiresIn`.
- `UPDATE: docs/sdk/AUTHENTICATION.md:86-88` - a nested session's renewal and expiry.

## Steps

1. Add the optional `expiresIn` to `Session.authenticated`.
2. Pass `expiresIn` to each chat in the `authenticate` handler of `handshake.ts`.
3. Check the awaited resources in the nested `authenticated` only for a token with no target.
4. Send `expiresIn` with the token to the host inside.
5. Keep each targeted token sent with an expiry in `expiring`.
6. Clear `expiring` when a new host inside starts.
7. Answer true in the nested `expired` for a token in `expiring`, and remove it.
8. Write the tests and update the docs.
9. Answer the nested `expired` true when the server inside reads `expired`.
10. Answer it false when the host inside sends `auth/required`.
11. Add a case where the backend inside takes no expiry, and the client out here gets `auth/required`.

## Validation

- `nested-proxy.test.ts`: a renewal reaches a signed-in server inside.
- `nested-proxy.test.ts`: a token with `expiresIn` runs out inside, and the server reads `authRequired` with reason `expired`.
- `nested-proxy.test.ts`: a token with no expiry makes `expired` answer false.
- `nested-proxy.test.ts`: an expiry asked before the clock inside runs out waits, and answers true.
- `authenticate-target.test.ts`: a chat gets the token's `expiresIn`, and no value for a token without one.
- `nested-proxy.test.ts`: a backend inside with no `expired` leaves the client out here with `auth/required`.
- The sdk, agent-claude and computer suites pass.

## Resume

The expiry reaches the host inside through `expiresIn` on `authenticate`, which AHP 1.1.0 already has.
AHP 1.1.0 has no message for a client to expire a token, and ahpd has no `x-ahpd` method for it.
The nested session sends the token with the same `expiresIn`, so the host inside keeps its own clock.
That clock calls the inner backend's `expired`, and the server state comes out as the session's own.
The host inside gets the token a moment after the host out here, so its clock runs out a moment later.
A targeted token goes inside whether its server waits or not, and the host inside refuses a server its session does not publish.
The shape follows `git://fc8b490fa` and `git://e1a23f511`, which match #513.
A token goes in `expiring` only after the host inside answers, as a renewal there is recorded only after its reconnect.
The nested `expired` answers false when the host inside has gone, as a backend with no running CLI answers false there.
On 2026-11-29 the review found a regression in `8d25e23e0`. Step 7 answers true for every token sent with an expiry, so a backend inside with no `expired` leaves its client with no signal. Steps 9 to 11 fix it.
Step 7 now waits: the nested `expired` answers from what the host inside says.
`pump` answers true when the mirror shows the server inside `authRequired` with reason `expired`.
`pump` answers false on an `auth/required` with reason `expired` for the resource from the host inside.
AhpClient hands that `auth/required` to the inner session's subscription, because its channel is the inner session.
Each answer counts only once the token's clock has run out, so an earlier state of the server answers nothing.
An answer that arrives before the host out here asks is kept for its `expired` call.
The wait ends after the inner request timeout, `timeoutMs`, and then answers false, so the host out here sends `auth/required`.
A renewal and a new host inside answer false for a waiting expiry.
The fixture now publishes its server with `session/customizationsChanged`, as a Claude session does; the mirror held no row before.
Neither commit hands `expiresIn` to a session, so the optional `expiresIn` of `authenticated` is new in this task.
