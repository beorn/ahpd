---
title: A request names a field it does not read - implemented
date: 2026-12-01
refs:
  - git://048c9dc515236aa0f205406e6e95575d41912e50
  - "[code://packages/sdk/src/plugins/validate.ts](../../../../packages/sdk/src/plugins/validate.ts)"
  - "[code://packages/sdk/test/plugin-validate.test.ts](../../../../packages/sdk/test/plugin-validate.test.ts)"
---

A plugin that passes `startSession` or `startChat` a field the request does not have is refused, and the refusal names the field. It also lists the fields the request has. Before, the field was dropped with no word, so a plugin that passed `resume` got a second session.

## What was built

- [`packages/sdk/src/plugins/validate.ts`](../../../../packages/sdk/src/plugins/validate.ts) - `SESSION_REQUEST_FIELDS` and `CHAT_REQUEST_FIELDS` list every field of `SessionRequest` and `ChatRequest`. `foreignKey` finds the first key a request does not have, and each check refuses it through `miss` before reading any field.
- [`packages/sdk/test/plugin-validate.test.ts`](../../../../packages/sdk/test/plugin-validate.test.ts) - three cases: `resume` on `startSession`, `parent` on `startChat`, and a request naming every field of each type.
- [`docs/plugins/PLUGINS.md`](../../../../docs/plugins/PLUGINS.md) - the sentence on the refusal in *Starting a session as an owner*, naming both requests.
- [`docs/updates/v0_16.md`](../../../../docs/updates/v0_16.md) - one line under `### Upgrading`, naming `host.sessionOpens` and `host.connect()` for a saved session, and one under `### Plugins`.

## Verified

- `packages/sdk/test/plugin-validate.test.ts` passes through the test queue, 44 cases.
- `packages/sdk/test/plugin-start-session.test.ts` passes, 9 cases.
- Every suite under `packages/bot/test` passes one at a time through the queue: 16 suites, 289 cases.
- `pnpm typecheck` passes under the typecheck lock.
- `lint-prose.mjs` on the plan folder reports nothing.

## Departures from the plan

- The two field lists are keyed by `Record<keyof SessionRequest, true>` and `Record<keyof ChatRequest, true>`. A field added to a request type, or removed from it, fails the typecheck until the list matches. The plan wrote them as plain lists.

## Left for later

- none.
