---
title: A proxied call ends on any end
status: implemented
depends: []
layer: "sdk tools"
refs:
  - "[code://packages/sdk/src/tools/server.ts#L282-L345](../../../../packages/sdk/src/tools/server.ts#L282-L345) - `send` and the streamed answer"
---

## Objective

A proxied call leaves `proxied.inflight` when its response ends, errors or is cancelled, and an upstream that does not answer in `clientToolTimeoutMs` is aborted.

## Files

- `UPDATE: packages/sdk/src/tools/server.ts:342` - call `done` on flush, on cancel and on a stream error.
- `UPDATE: packages/sdk/src/tools/server.ts:282-299` - abort the call's controller after the limit.
- `UPDATE: packages/sdk/test/` - the proxy suite; find it with `rg -ln "inflight" packages/sdk/test`.

## Steps

1. Add `cancel: done` to the `TransformStream`, and call `done` when the piped stream rejects.
2. Arm a timer of `clientToolTimeoutMs` that aborts `abort`; clear it in `done`.
3. Answer an aborted call with the proxy's own failure, the answer an unreachable upstream gets.
4. Add cases for an errored body, a cancelled body and an upstream that never answers.

## Validation

- Each case ends with `inflight` empty.
- The proxy fails the upstream that never answers after the limit.
- `node tools/test-run.mjs <the suite>` passes.

## Resume

- Built on 2026-11-30: `done` on flush, cancel and a rejected pipe; a timer of `clientToolTimeoutMs` aborts a call with no answer.
- `tools-proxy.test.ts` passes through the test queue, 10 cases with 3 new ones.
