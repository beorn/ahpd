---
title: A plugin connection is checked on every host
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/admission.ts#L352-L380](../../../../packages/sdk/src/host/admission.ts#L352-L380) - the command gate"
---

## Objective

A plugin's own connection is held to its entry's grants at the command gate, the action gate and two config checks.
That holds whether the host has users or not.

## Files

- `UPDATE: packages/sdk/src/host/admission.ts:365-380` - the early return skips only a root connection, or a connection that is not a plugin on a host with no users.
- `UPDATE: packages/sdk/src/host/actions.ts:163` - the action gate checks a plugin connection with no users too.
- `UPDATE: packages/sdk/src/host/chatactions.ts:2026` - the config write check holds a plugin connection to its grants.
- `UPDATE: packages/sdk/src/host/chatactions.ts:2324` - the second config write check holds a plugin connection to its grants.
- `CREATE: packages/sdk/test/plugin-grants-no-users.test.ts` - a plugin with one grant on a host with no users, at each of the four gates.
- `UPDATE: docs/sdk/USERS.md` - the one-person section says a plugin is still held to its grants.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.
- `UPDATE: packages/sdk/src/host/gate.ts` - `unchecked`, the one rule the four gates share.
- `UPDATE: packages/server/src/plugins.ts` - the loader reads `ahpd.needs` and hands it to an entry with no `grants` on a host with no users.
- `UPDATE: packages/push/package.json` - `ahpd.needs`.
- `UPDATE: packages/webhook/package.json` - `ahpd.needs`.
- `UPDATE: packages/server/test/fixtures/plugin-connect/package.json` - `ahpd.needs` for the fixture plugin.
- `UPDATE: packages/server/test/plugin-connect.test.ts` - an entry's own list wins over the manifest's needs.
- `UPDATE: docs/plugins/PLUGINS.md` - the `needs` field and the connection's grants.

## Steps

1. Change the early return in `admit` so a plugin principal with no users directory goes on to the check.
2. Make the sign-in data of a refusal empty when the host has no users directory.
3. Apply the same rule at the action gate in `actions.ts:163`.
4. Apply the same rule at the two config write checks in `chatactions.ts`.
5. Write the test: the host refuses a plugin with only `session:write` a terminal write and a config write.
6. Check in the same test that the root connection and a client connection are still admitted.
7. Update `docs/sdk/USERS.md` and add the release note.

## Validation

- `plugin-grants-no-users.test.ts` passes, and fails with the old early return.
- The sdk suite passes. Users tests such as `users-gate-commands.test.ts` keep passing.

## Resume

Built on 2026-11-28. Holding every plugin to its entry alone broke four in-tree plugins on a one-person host. Softov chose that the manifest asks and the entry narrows.

