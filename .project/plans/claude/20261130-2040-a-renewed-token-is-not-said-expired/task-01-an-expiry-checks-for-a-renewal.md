---
title: An expiry checks for a renewal
status: implemented
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L226-L235](../../../../packages/sdk/src/host/handshake.ts#L226-L235) - the notice after the await"
---

## Objective

The expiry notice goes out only when the token is still gone after the server answered. A chat that throws on an expiry is logged.

## Files

- `UPDATE: packages/sdk/src/host/handshake.ts:227` - return when `taken` or `connection.tokens.has(key)`.
- `UPDATE: packages/sdk/src/host/handshake.ts:248` - log the chat's error before it answers `false`.
- `UPDATE: packages/sdk/test/` - the token expiry suite; find it with `rg -ln "reason: 'expired'" packages/sdk/test`.

## Steps

1. Change the check at `handshake.ts:227` to `if (taken || connection.tokens.has(key)) return;`.
2. Log the error in the `.catch` at `handshake.ts:248` with the session and the resource.
3. Add a case: a chat whose `expired` resolves after a renewal of the same key.

## Validation

- The case sends no `auth/required`.
- The host logs a chat whose `expired` throws, once, and tells the client `expired`.
- `node tools/test-run.mjs <the suite>` passes.

## Resume
