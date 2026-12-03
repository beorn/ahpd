---
title: An access line names its actor
status: todo
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/admission.ts#L344-L352](../../../../packages/sdk/src/host/admission.ts#L344-L352) - `denied`"
  - "[code://packages/sdk/src/log.ts#L12-L30](../../../../packages/sdk/src/log.ts#L12-L30) - the logger"
---

## Objective

Every access refusal and every allowed write is one line in beorn's format, with the actor and how its id was proven.

## Files

- `CREATE: packages/sdk/src/host/accesslines.ts` - the actor record and `accessLine`.
- `UPDATE: packages/sdk/src/host/admission.ts:344-352` - `denied` writes a line before it throws.
- `UPDATE: packages/sdk/src/host/reach.ts` - a folder refusal and an allowed write write a line.
- `UPDATE: packages/sdk/src/host/gate.ts` - a `session:others` refusal writes a line.
- `UPDATE: packages/sdk/src/host/tooling.ts` - a tool path refusal writes a line.
- `CREATE: packages/sdk/test/access-lines.test.ts` - the cases in *Validation*.

## Steps

1. Read the line format and the actor record in beorn's `git://f64c574c1` and `git://3170cd1e6`.
2. Write `accessLine` to that format, with no token and no secret in any field.
3. Name the actor as a person, a plugin, root or nobody, with how its id was proven.
4. Call it at each refusal point the plan names, at `warn`.
5. Call it for each allowed write, at `info`.
6. Write one line for each turn's start, with its actor.

## Validation

- `access-lines.test.ts`: a refused `resourceRead`, a refused subscribe and a refused tool path each write one line.
- An allowed `resourceWrite` writes one line at `info`.
- No line holds the connection token or a sign-in token.
- `node tools/test-run.mjs packages/sdk/test/access-lines.test.ts` passes.

## Resume
