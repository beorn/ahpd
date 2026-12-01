---
title: Every opening call has a bound
status: implemented
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/opening.ts#L455-L465](../../../../packages/agent-acp/src/session/opening.ts#L455-L465) - `quietly`"
---

## Objective

`authenticate`, the `set*` calls, and the listing's `initialize`, `session/load` and `session/list` fail after `openingQuietMs` of silence.

## Files

- `UPDATE: packages/agent-acp/src/session/opening.ts:564` - `authenticate` through `quietly`.
- `UPDATE: packages/agent-acp/src/session/config.ts:380-545` - each `set*` call through the same bound.
- `UPDATE: packages/agent-acp/src/catalog.ts:485,583-586,819-832` - the listing's calls through the same bound.
- `UPDATE: packages/agent-acp/test/` - a case per caller.

## Steps

1. Move `quietly` to `session/quiet.ts` if `config.ts` and `catalog.ts` cannot reach it.
2. Wrap each call in the list.
3. Add a case per caller with a server that never answers.

## Validation

- Each case fails with the call's name after `openingQuietMs`.
- `node tools/test-run.mjs <the suites>` passes.

## Resume

Built on 2026-11-30. `quietly` lives in `session/quiet.ts`; `authenticate`, every `set*` call of `config.ts`, and the catalogue's `initialize`, `session/load` and `session/list` take it with `openingQuietMs`. The holds also read `ctx.answering`, so a host call does not count as silence on these calls either.
