---
title: An ask path is a managed ask
status: done
depends: [task-01-a-record-holds-ask-rules.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L643-L725](../../../../packages/sdk/src/host/spawn.ts#L643-L725) - the approval path"
  - "[code://packages/sdk/src/host/spawn.ts#L581](../../../../packages/sdk/src/host/spawn.ts#L581) - `personRulesOf`, the owner's own rules"
  - "[code://packages/sdk/src/host/permissions.ts#L51](../../../../packages/sdk/src/host/permissions.ts#L51) - `MANAGED_CONFIRMATION_OPTIONS`"
---

## Objective

A tool question whose path is under one of the session owner's ask rules is a managed ask.
It offers Allow Once and Skip, and Allow All and `autoApprove` do not answer it.

## Files

- `UPDATE: packages/sdk/src/host/spawn.ts:643-725` - the owner's ask rules join the managed decision before auto-approval.
- `UPDATE: packages/sdk/src/host/permissions.ts` - a matcher of a request path against `folder:` and `file:` entries, by realpath.
- `CREATE: packages/sdk/test/ask-rules.test.ts` - the cases in *Validation*.

## Steps

1. Read the session owner's `Principal` where spawn.ts reads `personRulesOf`.
2. Write `asksFor(rules, path)`: true when the realpath of `path` is a `file:` entry or under a `folder:` entry.
3. Resolve each entry by realpath, and treat an entry that does not resolve as its written path.
4. Set `managed` in spawn.ts when the request carries a path and `asksFor` answers true.
5. Keep the deny checks first, so a deny still refuses the call.
6. Skip the check under `managedRules: handed`, as for the operator's rules.
7. Leave the person's own `ask` rules in `permissions` as they are.

## Validation

- `ask-rules.test.ts`: a read under an owner's `folder:` rule asks with Allow Once and Skip only.
- The same read asks with the session's `autoApprove` on and with the global Allow All on.
- A path that leaves the folder through `..` or a link does not match; a link into the folder matches.
- A deny rule on the folder refuses the call.
- A session of another owner, without the rule, answers as today.
- `node tools/test-run.mjs packages/sdk/test/ask-rules.test.ts packages/sdk/test/host-permissions.test.ts` passes.

## Resume
