---
title: The first signal escalates after 10 s
status: implemented
depends: []
layer: "tools"
refs:
  - "[code://tools/test-run.mjs#L82-L99](../../../../tools/test-run.mjs#L82-L99) - `pass`"
---

## Objective

After the first `SIGINT` or `SIGTERM`, the launcher waits 10 s, then kills vitest's group as a second signal does.

## Files

- `UPDATE: tools/test-run.mjs:87-97` - arm an unref'd 10 s timer on the first signal that calls `pass` again.
- `UPDATE: tools/test/` - the launcher suite; find it with `rg -ln "test-run.mjs" tools packages/*/test`.

## Steps

1. In `pass`, on the first signal, arm `setTimeout(() => pass(signal), 10_000).unref()`.
2. Add a case with a child that ignores `SIGTERM`.

## Validation

- The launcher kills the child about 10 s after one `SIGTERM`, and exits.
- A child that stops on `SIGTERM` ends as before.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

- Built on 2026-11-30: the first signal arms an unref'd 10 s timer that calls `pass` again. The launcher suite has a case whose vitest and worker ignore `SIGTERM`.
- `tools/test-run.test.ts` passes, 9 cases; `pnpm typecheck` passes.
