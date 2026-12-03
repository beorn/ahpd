---
title: The docs drop the open loopback
status: done
depends: [task-01-a-loopback-start-needs-a-credential.md]
layer: "docs"
refs:
  - "[code://docs/sdk/AUTHENTICATION.md#L34](../../../../docs/sdk/AUTHENTICATION.md#L34) - the open loopback sentence"
  - "[code://docs/server/CONNECT.md#L43](../../../../docs/server/CONNECT.md#L43) - the loopback host with no token"
---

## Objective

The docs say that every start on a port needs a credential, and that `--without-connection-token` is the explicit open host.

## Files

- `UPDATE: docs/sdk/AUTHENTICATION.md:34` - the rule replaces the open loopback sentence.
- `UPDATE: docs/server/CONNECT.md:43` - a client of a loopback host passes its token.

## Steps

1. Replace "Loopback with no token needs no secret" with the rule and its four credentials.
2. Say that a users file counts when it names at least one person.
3. Say that a `--stdio` start needs none.
4. Remove the loopback host with no token from `CONNECT.md`.

## Validation

- Every relative link in the two docs resolves.

## Resume
