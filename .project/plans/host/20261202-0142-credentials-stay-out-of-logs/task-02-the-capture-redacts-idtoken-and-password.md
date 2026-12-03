---
title: The capture redacts an ID token and a password
status: done
depends: []
layer: "server, docs"
refs:
  - "[code://packages/server/src/wire.ts#L104-L130](../../../../packages/server/src/wire.ts#L104-L130) - the replacer"
  - "[code://docs/sdk/HOST.md#L122](../../../../docs/sdk/HOST.md#L122) - the list of what the capture redacts"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/ahpJsonlLogger.ts#L432-L462 - VS Code's two rules
---

## Objective

The capture writes `<redacted>` for `idToken` on `authenticate`, beside `token`, and for every string field named `password` in any object.

## Files

- `UPDATE: packages/server/src/wire.ts:104-130` - the `authenticate` rule covers `token` and `idToken`; a new rule covers `password`.
- `UPDATE: docs/sdk/HOST.md:122` - the list of redacted fields names both.
- `UPDATE: packages/server/test/wire-writer.test.ts` - the cases in *Validation*.

## Steps

1. Redact `token` and `idToken` on `authenticate`, as VS Code's `secrets` list does.
2. Leave a field that already holds a marker as it came.
3. Redact a `password` field that holds a string, in any object the replacer visits.
4. Add both to the `wire` paragraph of `HOST.md`.

## Validation

- `packages/server/test/wire-writer.test.ts`: an `authenticate` with `token` and `idToken` writes both as `<redacted>`; one with `idToken` already `[REDACTED]` keeps it.
- The same file: `{ "a": { "password": "x" } }` writes `<redacted>`, and `{ "password": 3 }` stays.
- The server suite passes.

## Resume

Done on 2026-12-02: the replacer writes `<redacted>` for `token` and `idToken` on `authenticate`, and for any string field named `password` in any object.
The `wire` paragraph of `HOST.md` names both.
Found: nothing the plan did not know.
Left: nothing.
