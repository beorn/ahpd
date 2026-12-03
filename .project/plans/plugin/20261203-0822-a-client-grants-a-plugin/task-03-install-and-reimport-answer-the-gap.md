---
title: Install and reimport answer the gap
status: done
depends: [task-01-the-row-says-what-it-asks-for.md]
layer: "server, docs"
refs:
  - "[code://packages/server/src/pluginschannel.ts#L484-L536](../../../../packages/server/src/pluginschannel.ts#L484-L536) - the served install, which reads the id after the apply"
  - "[code://packages/server/src/pluginschannel.ts#L818-L829](../../../../packages/server/src/pluginschannel.ts#L818-L829) - the reload method"
  - "[code://docs/plugins/WEBHOOKS.md#L323](../../../../docs/plugins/WEBHOOKS.md#L323) - the webhook entry with four grants"
---

## Objective

The answers of `x-ahpd/plugins/install` and `x-ahpd/plugins/reload` carry `ungranted` when the entry lacks a grant.
A client reads it and asks the person, with no second request.

## Files

- `UPDATE: packages/server/src/pluginschannel.ts:484-536` - the install answer carries `ungranted`.
- `UPDATE: packages/server/src/pluginschannel.ts:818-829` - the reload answer carries `ungranted`.
- `UPDATE: packages/server/test/plugin-grants.test.ts` - the answers' cases.
- `UPDATE: docs/plugins/PLUGINS.md` - the two answers, and the flow: answer, ask, *Allow*.
- `UPDATE: docs/plugins/WEBHOOKS.md:323` - the entry with the manifest's six grants.

## Steps

1. After the install's apply, read `ungrantedOf` for the id it answers, and add `ungranted` when it is not empty.
2. Do the same after the reload's apply, so a new version that asks for more is said.
3. Write two cases: an install that lacks two grants, and a reload whose manifest gained one.
4. Write the docs, and correct the webhook entry to the six grants of its manifest.

## Validation

- The two `plugin-grants.test.ts` cases pass.
- `npm test -w packages/server` passes.
- `npm run typecheck` passes.

## Resume

- **Done 2026-12-03:** the install and the reload answer `ungranted` from `ungrantedNow`, read after the apply. `WEBHOOKS.md` shows the six grants with what each is for, from the gate's table. `docs/updates/v0_17.md` has a line for this plan and one for the reimport plan.
