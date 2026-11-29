---
title: A plugin is held to its grants - implemented
date: 2026-11-28
refs:
  - "[code://packages/sdk/src/host/gate.ts](../../../../packages/sdk/src/host/gate.ts)"
  - "[code://packages/server/src/plugins.ts](../../../../packages/server/src/plugins.ts)"
---

A plugin's own connection is held to a list of grants on every host. On a host with no users directory, the list is the entry's `grants`, or else the `needs` the plugin's manifest declares.

## What was built

- [`code://packages/sdk/src/host/gate.ts`](../../../../packages/sdk/src/host/gate.ts) - `heldToGrants`: the root is never held, and with no users no connection is held but a plugin's own.
- [`code://packages/sdk/src/host/admission.ts`](../../../../packages/sdk/src/host/admission.ts) - the command gate uses it, and a refusal with no users asks for no sign-in.
- [`code://packages/sdk/src/host/actions.ts`](../../../../packages/sdk/src/host/actions.ts) - the action gate uses it.
- [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts) - the two config write checks use it.
- [`code://packages/server/src/plugins.ts`](../../../../packages/server/src/plugins.ts) - `ahpd.needs`, read from the manifest and given to an entry with no `grants` on a host with no users.
- push and webhook declare their `needs`.
- Task 02: Allow All in `chatactions.ts`, `mayRead` in `lifecycle.ts`, the computer check in `sessionmethods.ts`, and `seesConfig` and `seesAccount` in `gate.ts` ask `heldToGrants`.
- Task 02: `callerMay` in `tooling.ts` asks it for a sessionless tool's caller.
- Task 02: `mayUseAgent` in [`code://packages/sdk/src/agents/usable.ts`](../../../../packages/sdk/src/agents/usable.ts) asks it, so a host agent takes a plugin's `session:write`. webhook asks `session:write` in its `needs`.
- Task 02: [`code://packages/sdk/test/users-read-census.test.ts`](../../../../packages/sdk/test/users-read-census.test.ts) lists every `options.users` read in the sdk, each tagged `grant` or `identity`.

## Verified

- `plugin-grants-no-users.test.ts`: 4 cases. With the old gates, the command and the action refusals fail.
- `plugin-connect.test.ts`: 9 cases, among them an entry's own list over the manifest's needs.
- The sdk suite passes 5440 cases. The server, push, webhook, bot and tunnel-devtunnel suites pass.
- Task 02: `plugin-grants-no-users.test.ts` has 11 cases, and each new case fails with its own change reverted. `users-read-census.test.ts` fails on a new read or a copied one. `webhook-needs.test.ts` fails without `session:write` in the manifest.
- Task 02: the sdk, computer, server, webhook, bot, tunnel-devtunnel and agent-claude suites pass.

## Departures from the plan

- The manifest field `ahpd.needs` and the loader change are new. Holding every plugin to its entry alone broke push, webhook, tunnel-devtunnel and agent-claude on a one-person host.
- `heldToGrants` in `gate.ts` is the one rule every gate shares, in place of one edit per gate. Task 01 named it `unchecked`, and task 02 renamed it to the name in beorn's fork.
