---
title: A proxied answer ends by its bound
status: done
depends: []
layer: "sdk, server, agent-acp"
refs:
  - "[code://packages/sdk/src/tools/server.ts#L269-L383](../../../../packages/sdk/src/tools/server.ts#L269-L383) - `forward`"
  - "[code://packages/sdk/src/tools/server.ts#L668-L678](../../../../packages/sdk/src/tools/server.ts#L668-L678) - the bound set when a pass-through opens"
  - "[code://packages/sdk/src/types/agent.ts#L65-L72](../../../../packages/sdk/src/types/agent.ts#L65-L72) - `ConfiguredHttpMcpServer`"
  - "[code://packages/server/src/commands/options.ts#L373-L394](../../../../packages/server/src/commands/options.ts#L373-L394) - `mcpServerSchema`"
  - "[code://packages/server/src/commands/options.ts#L849](../../../../packages/server/src/commands/options.ts#L849) - `clientToolTimeoutMs`, the daemon key the cap copies"
---

## Objective

A proxied request with a body is bound until the answer's last byte.
A JSON answer is read whole within the bound.
An event stream restarts the bound at each event and ends at its cap when one is set.
A `GET` stream keeps no bound past its headers.

## Files

- `UPDATE: packages/sdk/src/tools/server.ts:129-148` - `ProxyUpstream` takes `timeoutMs` and `streamMaxMs`.
- `UPDATE: packages/sdk/src/tools/server.ts:269-383` - the bound past the headers, the JSON read, the event timer, the cap and the last error event.
- `UPDATE: packages/sdk/src/tools/server.ts:668-678` - the upstream's own limits win over the host's.
- `UPDATE: packages/sdk/src/types/agent.ts:65-72` - `timeoutMs` and `streamMaxMs` on `ConfiguredHttpMcpServer`.
- `UPDATE: packages/server/src/commands/options.ts:373-394` - the two fields in `mcpServerSchema`, whole numbers at or above 0.
- `UPDATE: packages/server/src/commands/options.ts:849` - the daemon key `mcpStreamMaxMs`, default 0, beside `clientToolTimeoutMs`.
- `UPDATE: packages/agent-acp/src/session/opening.ts:278-299` - `proxyOf` passes the server's limits.
- `UPDATE: packages/sdk/test/tools-proxy.test.ts` - the cases in *Validation*.

## Steps

1. Keep the timer armed past the headers for a request with a body.
2. For `application/json`, read the body whole within the bound, then send it.
3. For `text/event-stream`, restart the timer at each event that passes through.
4. Arm a second timer for `streamMaxMs` when it is above 0, from the first byte.
5. When either timer fires on a JSON answer, answer the JSON-RPC error with the request's id.
6. When either fires on a stream, send one event with that error, then close the stream.
7. Clear the timer once the headers of a `GET` came, as today.
8. Take the upstream's `timeoutMs` over the host's, and `streamMaxMs` over `mcpStreamMaxMs`.
9. Add the fields to the type, the schema and `proxyOf`, and the daemon key to the options.

## Validation

- `packages/sdk/test/tools-proxy.test.ts`: a JSON body that stalls after its headers gets a JSON-RPC error with the request's id.
- The same file: an event stream with an event every 50 ms runs past a 100 ms bound.
- The same file: a stream that goes quiet ends with an error event.
- The same file: `streamMaxMs: 300` ends a stream that never goes quiet; a `GET` stream runs past the bound.
- The same file: the cases of `acp/20261130-2040` still pass.
- The sdk, server and agent-acp suites pass.

## Resume

Built on 2026-12-02.
`ProxyUpstream` takes `timeoutMs` and `streamMaxMs`, and `openProxy` takes the server's values over the host's.
`forward` keeps the idle bound past the headers of a request with a body, restarts it at each chunk of an event stream, and runs the `streamMaxMs` cap from the first chunk.
A non-event-stream answer is read whole, and a run-out is answered with the request's own JSON-RPC error.
An event stream gets one last `data:` event, then closes.
A `GET` has no idle bound past its headers, but the cap applies to it because step 4 does not exempt it.
A 401 hold pauses the idle bound, because that wait is on a person; `send` re-arms it for the retry.
`HttpMcpServer` also carries the two limits, so agent-acp reads them from the server a session is handed.
`mcpStreamMaxMs` needed `config.ts` and `run.ts` beside the key in `options.ts` to reach `toolServers`.
`tools-proxy.test.ts` has four new cases, and the three config/schema and token-proxy files pass.
- Review fix, 2026-12-02, on Softov's answer: `streamMaxMs` caps only the event-stream answer to a request that carries a body; a `GET` stream keeps no bound, and `tools-proxy.test.ts` reads a `GET` stream for three times the cap with no refusal.
