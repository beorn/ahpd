---
title: A web page cannot open a socket - implemented
date: 2026-12-02
refs:
  - git://47874b795e811d2b7adddaf0947e01b2779eb298 - #574
  - "[code://packages/sdk/src/listen.ts](../../../../packages/sdk/src/listen.ts)"
  - "[code://packages/server/src/commands/run.ts](../../../../packages/server/src/commands/run.ts)"
  - "[code://docs/server/CONNECT.md](../../../../docs/server/CONNECT.md)"
---

A web page from another site can no longer open the daemon's socket.
The handshake is refused by its `Origin` before the token is read.
The socket's plain answers no longer tell a page whether a token worked.

## What was built

- [`code://packages/sdk/src/listen.ts`](../../../../packages/sdk/src/listen.ts) - `listen` takes `origins`, a list or a function of the bound port. A present `Origin` not on it gets 403 `@gate/ws-foreign-origin`, on Node, Bun and Deno. No `Origin` goes on to the token. Left out, the loopback names at the bound port are admitted.
- [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts) - the daemon passes the API's allow list.
- The list holds the loopback names, the `resource` origin, each `--origin`, `vscode-file://vscode-app`, `ahpw://localhost`, `http://ahpw.localhost`, and a tunnel's URL when `tunnelHosts` is on.
- The plain 401, 426 and 403 answers carry `content-type` only, with no `Access-Control-Allow-Origin`.
- A bad frame, such as invalid UTF-8, closes only its own socket and no longer ends the daemon.
- [`code://docs/server/CONNECT.md`](../../../../docs/server/CONNECT.md) holds the origin rule. `REMOTE.md`, `AUTHENTICATION.md`, `AHP.md` and `docs/updates/v0_17.md` are updated.

## Verified

- `listen.test.ts` covers foreign, null and absent origins, the loopback default, list and function forms, no CORS header and a bad frame.
- `listen-identity.test.ts`, `server-http.test.ts` and `tunnels.test.ts` cover the three origins, `--origin`, an unlisted origin and `tunnelHosts`.
- The sdk, server and computer suites pass.
- The three desktop origins come from each app's source. They are not yet checked in the running apps.

## Departures from the plan

- none.

## Left for later

- The check by hand of the three default origins - see [deferred.md](deferred.md).
