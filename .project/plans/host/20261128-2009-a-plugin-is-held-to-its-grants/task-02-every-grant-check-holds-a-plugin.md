---
title: Every grant check holds a plugin
status: done
depends: [task-01-a-plugin-connection-is-checked.md]
layer: "sdk"
refs:
  - git://2c18ddc14 - beorn's fork: the same four checks through one `heldToGrants`, and the census test
  - "[code://packages/sdk/src/host/gate.ts#L426-L446](../../../../packages/sdk/src/host/gate.ts#L426-L446) - `seesConfig` and `seesAccount`, which show the daemon's config and the account to every connection with no users"
  - "[code://packages/sdk/src/host/gate.ts#L538-L539](../../../../packages/sdk/src/host/gate.ts#L538-L539) - `unchecked`, task 01's rule"
  - "[code://packages/sdk/src/host/chatactions.ts#L2265](../../../../packages/sdk/src/host/chatactions.ts#L2265) - Allow All, which a plugin may switch on with no users"
  - "[code://packages/sdk/src/host/lifecycle.ts#L2678-L2681](../../../../packages/sdk/src/host/lifecycle.ts#L2678-L2681) - `mayRead`, which hands a plugin another session's transcript excerpt with no users"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1455-L1457](../../../../packages/sdk/src/host/sessionmethods.ts#L1455-L1457) - a session placed on a computer, which asks `computer:write` only with users"
  - "[code://packages/sdk/src/host/tooling.ts#L2707-L2710](../../../../packages/sdk/src/host/tooling.ts#L2707-L2710) - `callerMay`, a host tool call with no session, to classify"
---

## Objective

A plugin's own connection is held to its grants at the four checks task 01 did not reach.
A test lists every read of `options.users` in the sdk, so a new check that trusts a plugin fails the suite.

## Files

- `UPDATE: packages/sdk/src/host/gate.ts:538-539` - `unchecked` becomes `heldToGrants(connection, directory)`, beorn's name and its inverse.
- `UPDATE: packages/sdk/src/host/gate.ts:426-446` - `seesConfig` and `seesAccount` ask `heldToGrants`.
- `UPDATE: packages/sdk/src/host/chatactions.ts:2265` - Allow All asks `heldToGrants` before `session:configure`.
- `UPDATE: packages/sdk/src/host/chatactions.ts:2027` - the config write check, renamed to `heldToGrants`.
- `UPDATE: packages/sdk/src/host/chatactions.ts:2325` - the second config write check, renamed to `heldToGrants`.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:2678-2681` - `mayRead` asks `heldToGrants` before `session:read`.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1455` - the computer check asks `heldToGrants` before `computer:write`.
- `UPDATE: packages/sdk/src/host/admission.ts:365` - the command gate, renamed to `heldToGrants`.
- `UPDATE: packages/sdk/src/host/actions.ts:163` - the action gate, renamed to `heldToGrants`.
- `UPDATE: packages/sdk/src/host/tooling.ts:2707-2710` - `callerMay` asks `heldToGrants` where a plugin can be the caller.
- `UPDATE: packages/sdk/src/agents/usable.ts:69` - `mayUseAgent` asks `heldToGrants`, so a host agent takes a plugin's `session:write`.
- `UPDATE: packages/webhook/package.json:77` - `needs` asks `session:write`.
- `UPDATE: packages/server/test/fixtures/plugin-connect/package.json` - `needs` asks `session:write`.
- `CREATE: packages/webhook/test/webhook-needs.test.ts` - the manifest's `needs` start a session on `bot-chat` on a host with no users.
- `UPDATE: packages/sdk/test/plugin-grants-no-users.test.ts` - one case per check, refused without the grant and let through with it, and root let through.
- `CREATE: packages/sdk/test/users-read-census.test.ts` - every `options.users` read in `packages/sdk/src`, each tagged `grant` or `identity` with its reason.
- `UPDATE: docs/updates/v0_16.md` - the rc.2 Security line names the four checks too.

## Steps

1. Read `git show 2c18ddc14` in `/github/ahpd` with the `beorn` remote, and copy its shape.
2. Rename `unchecked` to `heldToGrants` and invert it, as `connection.root !== true && (directory || connection.principal?.plugin !== undefined)`.
3. Change every caller of `unchecked` to `!heldToGrants`.
4. Hold a plugin in `seesConfig`, `seesAccount`, Allow All, `mayRead` and the computer check through `heldToGrants`.
5. Find out if a `ToolCaller` can carry a plugin principal, and hold `callerMay` the same way where it can.
6. Add a case per check to `plugin-grants-no-users.test.ts`, and make each fail with its own change reverted.
7. Write `users-read-census.test.ts` on ahpd's lines, keyed by file and line text, as beorn's is.
8. Add the four checks to the rc.2 Security line.

## Validation

- `plugin-grants-no-users.test.ts`: each of the four checks refuses a plugin without the grant.
- `plugin-grants-no-users.test.ts`: each check lets through a plugin with the grant, and the root connection.
- `users-read-census.test.ts`: it passes on the tree.
- `users-read-census.test.ts`: a new `options.users` read makes it fail.
- The sdk suite and the computer suite pass, one at a time through the test queue.

## Resume

Built on 2026-11-28. `heldToGrants` in `gate.ts` replaces `unchecked`, and every grant check that trusted a plugin on a host with no users directory asks it. It takes the connection type of `unchecked`, so a `ToolCaller` fits it too.

A `ToolCaller` from the server's `/mcp` door is root or a signed-in person, never a plugin. `Host.sessionlessTools` takes any caller, so `callerMay` asks `heldToGrants` too, and a case holds it.

The Allow All refusal and its let-through are one case, so the case fails with its change reverted. The census counts each read, so a copied line is a new read. Every new case fails with its own change reverted.

On 2026-11-29 `mayUseAgent` was found to ask nothing on a host with no users directory, so a plugin there used a host agent without `session:write`. Softov chose to close it. `mayUseAgent` asks `heldToGrants`, and webhook and the plugin-connect fixture ask `session:write` in their `needs`.

The webhook case checks the manifest's `needs` against a real host. It does not drive the plugin's own `makeSession`, because the webhook suite runs the plugin over stub seams. The tunnel-devtunnel, agent-claude and bot plugins send no `createSession` on their own connection. Their suites pass with this change.
