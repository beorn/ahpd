---
title: Tests and dev start with a token
status: todo
depends: [task-01-a-loopback-start-needs-a-credential.md]
layer: "server, tools"
refs:
  - "[code://package.json#L18](../../../../package.json#L18) - `pnpm dev`"
  - "[code://packages/server/test/update.test.ts](../../../../packages/server/test/update.test.ts) - runs `status` with no flag"
---

## Objective

Every test, script and dev command that starts a daemon on a port passes a credential.

## Files

- `UPDATE: packages/server/test` - each start found with no credential gets a token or `--stdio`.
- `UPDATE: DEVELOPER.md` - `pnpm dev` with a token or `--without-connection-token`.

## Steps

1. Run `node tools/test-run.mjs packages/server/test` and list the starts that stop with the new words.
2. Give each one a token file or `--stdio`, whichever its case needs.
3. Search `scripts`, `tools`, `examples` and `docker` for `ahpd run` and `main.ts` starts with no credential.
4. Say in DEVELOPER.md how `pnpm dev` starts now.

## Validation

- `node tools/test-run.mjs packages/server/test` passes.
- `pnpm dev` with the documented flag starts.

## Resume
