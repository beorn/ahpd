---
title: A refused socket handshake writes a log line
created: 2026-12-03
refs:
  - git://669c08b1364bffaf7a182d6e35020d3d00cf00ac - the commit of this repository the facts were checked at
  - git://7a9da9a8530b202b643fe5be7283cb43161e2dba - "host: a web page cannot open a socket", which added the origin refusal
  - git://2d0d482498369f5206603f6bf3747657cf7d88dd - "Each access decision is one line", the access line format and `ahpd audit`
  - git://999769418e1111bf7a5c12efce408167278ff3fa - beorn's origin refusal on `beorn/fix/39719-ws-origin`, which writes no line either
  - "[code://packages/sdk/src/listen.ts#L295-L306](../../packages/sdk/src/listen.ts#L295-L306) - `foreignOrigin` and `foreignSentence`, the check and the 403 body"
  - "[code://packages/sdk/src/listen.ts#L336-L351](../../packages/sdk/src/listen.ts#L336-L351) - Bun refuses the origin with 403 and the token with 401, and writes nothing"
  - "[code://packages/sdk/src/listen.ts#L443-L455](../../packages/sdk/src/listen.ts#L443-L455) - Deno does the same"
  - "[code://packages/sdk/src/listen.ts#L536-L555](../../packages/sdk/src/listen.ts#L536-L555) - Node's `verifyClient` does the same"
  - "[code://packages/sdk/src/types/listen.ts#L150-L157](../../packages/sdk/src/types/listen.ts#L150-L157) - the listener's `log` option, read today only for a client closed for being behind"
  - "[code://packages/server/src/commands/run.ts#L2346-L2368](../../packages/server/src/commands/run.ts#L2346-L2368) - the daemon calls `listen` with no `log`"
  - "[code://packages/sdk/src/host/accesslines.ts#L5-L15](../../packages/sdk/src/host/accesslines.ts#L5-L15) - the access line format, and its rule that a line holds no header value"
  - "[code://packages/sdk/src/host/accesslines.ts#L40-L52](../../packages/sdk/src/host/accesslines.ts#L40-L52) - `spellValue` and `formatAccessLine`, which every writer uses"
  - "[code://docs/server/USERS.md#L80-L92](../../docs/server/USERS.md#L80-L92) - *The access log* and `ahpd audit`"
  - "[code://docs/server/CONNECT.md](../../docs/server/CONNECT.md) - *The origin rule*, which shows the 403 body a browser cannot read"
  - https://github.com/microsoft/vscode/blob/9f04a0193e2883b3cb6e8091b6eeb7ee9d519c5b/src/vs/platform/agentHost/node/webSocketTransport.ts#L189-L205 - VS Code's agent host logs each refused handshake at warn, checked at 9f04a019
  - https://websockets.spec.whatwg.org/#feedback-from-the-protocol - a page sees a failed handshake only as `error` and a close with code 1006, never the status
---

# A refused socket handshake writes a log line

Softov wants the daemon log to say why a client could not open the socket.
On 2026-12-03 ahpw could not connect to his dev daemon, and the client showed what looked like a token failure.
The cause was an origin missing from `origins`, refused since `7a9da9a85`.
The daemon log said nothing, even at `--log-level debug`, so the cause took a debug session to find.

## What others do

VS Code's agent host checks no origin, but it writes a `warn` line for each refused handshake: `Connection rejected: invalid request URL` and `Connection rejected: invalid connection token`.
ahpd follows VS Code here: every refusal is a `warning` line.

## What ahpd has today

- The socket refuses an `Origin` that is not on the list with 403, before the token is read, in each of the three runtimes ([`code://packages/sdk/src/listen.ts`](../../packages/sdk/src/listen.ts#L336-L351)).
- The socket refuses a missing or wrong token with 401 in the same three places.
- Neither refusal writes a line. The listener has a `log` option, but it reads it only for a client closed for being behind ([`code://packages/sdk/src/types/listen.ts`](../../packages/sdk/src/types/listen.ts#L150-L157)).
- The daemon passes no `log` to `listen` ([`code://packages/server/src/commands/run.ts`](../../packages/server/src/commands/run.ts#L2346-L2368)).
- A browser cannot read the 403 or the 401 body. The page sees only a close with code 1006, so the daemon log is the only place the reason can show.
- Every other access refusal is an `access deny` line at `warn` since `2d0d48249`, and `ahpd audit` reads those lines back.
- The access line format says a line holds no header value ([`code://packages/sdk/src/host/accesslines.ts`](../../packages/sdk/src/host/accesslines.ts#L5-L15)). The origin comes from the `Origin` header.

## Who writes

| Writer | Touches | What the change does to it |
| --- | --- | --- |
| beorn's fork | `packages/sdk/src/listen.ts`, from `999769418` | The fork has the same three refusal blocks with no line. A later merge from the fork meets a conflict in those blocks. |
| MayCXC's fork | none of these files | Nothing. |
| Open worktrees on 2026-12-03 | none of these files | Nothing. |

## The change

- Each refused handshake writes one `access deny` line at `warn`, in each of the three runtimes.
- The 403 for an origin and the 401 for a token both write a line (Softov, 2026-12-03: "Origin and token").
- The line uses `formatAccessLine`, so `ahpd audit` reads it with the other refusals (Softov, 2026-12-03: "An access deny line").
- The line names the gate, the reason and the caller's address. It names no actor, because no token was read.
- An origin refusal writes the origin, spelled by `spellValue`, so a quote or a space in it cannot forge a line.
- A token refusal writes no part of the token.
- The access line format, in `accesslines.ts` and in *The access log* of `USERS.md`, says that `Origin` is the one header value a line keeps.
- The daemon passes its log to `listen`.
