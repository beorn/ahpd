---
title: A plain answer has no CORS header
status: done
depends: []
layer: "sdk listen"
refs:
  - "[code://packages/sdk/src/listen.ts#L245-L259](../../../../packages/sdk/src/listen.ts#L245-L259) - `PLAIN_HEADERS`"
---

## Objective

The plain 401, 426 and 403 of the WebSocket port send `content-type` only, so a page of another site cannot read their status.

## Files

- `UPDATE: packages/sdk/src/listen.ts:245-259` - `PLAIN_HEADERS` keeps `content-type`, and its comment says why.
- `UPDATE: packages/sdk/test/listen.test.ts` - the header cases.

## Steps

1. Remove `access-control-allow-origin` from `PLAIN_HEADERS`.
2. Rewrite the comment: a page may not test a token, nor find a local host.

## Validation

- The 401, 426 and 403 carry no `access-control-allow-origin`.
- `node tools/test-run.mjs packages/sdk/test/listen.test.ts` passes.

## Resume

Done. `PLAIN_HEADERS` sends `content-type` alone. The plain 401, 426 and 403 carry no `access-control-allow-origin`, so a page of another site cannot test a token, nor find a local host. The header cases are in `listen.test.ts`; `listen-identity.test.ts` and `server-http.test.ts` now assert the header's absence where they asserted `*`.
