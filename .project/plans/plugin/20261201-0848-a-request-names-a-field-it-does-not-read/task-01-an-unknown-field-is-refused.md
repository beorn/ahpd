---
title: An unknown field is refused
status: implemented
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/plugins/validate.ts#L598-L741](../../../../packages/sdk/src/plugins/validate.ts#L598-L741) - the two request checks"
  - "[code://packages/sdk/src/types/plugin.ts#L97-L224](../../../../packages/sdk/src/types/plugin.ts#L97-L224) - the two request types"
---

## Objective

`checkSessionRequest` and `checkChatRequest` refuse a key that their request type does not have. The refusal names the key and the fields the request has.

## Files

- `UPDATE: packages/sdk/src/plugins/validate.ts:598-741` - a list of known keys per request, checked before the fields are read.
- `UPDATE: packages/sdk/test/plugin-validate.test.ts` - the cases in *Validation*.
- `UPDATE: docs/plugins/PLUGINS.md:1252` - say that a request with a field it does not have is refused.
- `UPDATE: docs/updates/v0_16.md` - one line under `### Upgrading` and one under `### Plugins` in `## 0.16.0 - unreleased`.

## Steps

1. Write the keys of `SessionRequest` and of `ChatRequest` as two lists in `validate.ts`.
2. In each check, after `asObject`, find the first key of the object that its list does not have.
3. Throw `miss(by, method, key, ...)` for that key, with the list of the fields the request has.
4. Keep every other check as it is.
5. Add a sentence on the refusal to *Starting a session as an owner* in `PLUGINS.md`.
6. Add the two notes lines, and name `connect()` with `sessionOpens` as the way to reattach a saved session.

## Validation

- Case: `startSession` with a valid request plus `resume: 'ahp-session:/x'` throws, and the message names `resume`.
- Case: `startChat` with a valid request plus `parent: 'x'` throws, and the message names `parent`.
- Case: a request with every field of `SessionRequest` passes, and one with every field of `ChatRequest` passes.
- `node tools/test-run.mjs packages/sdk/test/plugin-validate.test.ts packages/sdk/test/plugin-start-session.test.ts` passes.
- `node tools/test-run.mjs packages/bot/test` passes.
- `pnpm typecheck` passes.
