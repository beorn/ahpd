---
title: The docs name the origin rule
status: done
depends: [task-02-the-daemon-passes-its-origins.md, task-03-a-plain-answer-has-no-cors-header.md]
layer: "docs"
refs:
  - "[code://docs/server/CONNECT.md#L43](../../../../docs/server/CONNECT.md#L43) - connecting a client"
  - "[code://docs/server/REMOTE.md#L22-L38](../../../../docs/server/REMOTE.md#L22-L38) - a remote host"
  - "[code://docs/sdk/AUTHENTICATION.md#L34-L42](../../../../docs/sdk/AUTHENTICATION.md#L34-L42) - the token docs"
---

## Objective

The docs say which origins the socket takes, and how to add one with `--origin`.

## Files

- `UPDATE: docs/server/CONNECT.md:43` - the origin rule, and the clients it lets through.
- `UPDATE: docs/server/REMOTE.md:22-38` - ahpapp on a `0.0.0.0` host reached by its address needs `--origin`.
- `UPDATE: docs/sdk/AUTHENTICATION.md:34-42` - the check runs before the token, and the plain answers send no CORS header.

## Steps

1. List the default origins: loopback at the port, `resource`, VS Code desktop and ahp-desk.
2. Show `--origin` for ahpw served elsewhere, the ahpw dev server and ahpapp by address.
3. Say that a handshake with no `Origin`, as from ahpc, goes on to the token check.
4. Quote the 403 text.

## Validation

- Every relative link in the three docs resolves.

## Resume

Done. CONNECT.md names the origin rule: the defaults, the 403 text, no `Origin` reaching the token check, and `--origin` for a page served elsewhere. REMOTE.md names `--origin` for ahpapp by address, and drops the old `Access-Control-Allow-Origin: *` sentence. AUTHENTICATION.md says the check runs before the token and the plain answers send no CORS header. AHP.md drops its stale `*` sentence too. Every relative link resolves.
