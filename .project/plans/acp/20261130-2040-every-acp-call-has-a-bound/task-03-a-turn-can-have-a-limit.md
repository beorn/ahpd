---
title: A turn can have a limit
status: implemented
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/opening.ts#L57](../../../../packages/agent-acp/src/session/opening.ts#L57) - the record options of the bounds"
---

## Objective

A record option `turnLimitMs` fails a turn that runs longer than it, whatever the server writes. 0, the default, is no limit.

## Files

- `UPDATE: packages/agent-acp/src/session/opening.ts:57` - add `turnLimitMs` to the options read.
- `UPDATE: packages/agent-acp/src/session/turn.ts` - the prompt's look fails past the limit.
- `UPDATE: packages/agent-acp/package.json` - the option in the record schema, with its description.
- `UPDATE: docs/` - the page that lists the ACP bounds; find it with `rg -ln "promptQuietMs" docs`.
- `UPDATE: packages/agent-acp/test/` - the silence suite.

## Steps

1. Read `turnLimitMs` with the other bounds.
2. In the prompt's look, fail with the provider and the limit once the turn has run past it.
3. Describe the option in the schema and the docs.
4. Add a case: a server that writes every second and never ends, with a limit of 3 s.

## Validation

- The case fails the turn after 3 s.
- With no limit, the case runs until a stop.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

Built on 2026-11-30. `turnLimitMs` is read with the other bounds, in `LIVE_KEYS` and in `RECORD_FIELDS` (the schema lives in `plugin.ts`, not `package.json`), and described in `README.md`. `promptLook` fails the turn at the limit even while the server keeps writing; the fixture's `chatty` server writes every second.
