---
title: A sleep refusal names its watcher
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/sleep.ts#L208-L216](../../../../packages/sdk/src/host/sleep.ts#L208-L216) - `watched`"
  - "[code://packages/sdk/src/host/sleep.ts#L248](../../../../packages/sdk/src/host/sleep.ts#L248) - the refusal"
  - "[code://packages/sdk/src/host/sleep.ts#L432](../../../../packages/sdk/src/host/sleep.ts#L432) - the other reader of `watched`"
  - git://078786736 - beorn's version
---

## Objective

A sleep refused because a client watches the session says which channel, which client id and, where the connection has one, which socket.

## Files

- `UPDATE: packages/sdk/src/host/sleep.ts:208-216` - `watching` answers the first watcher found, as a short text, or nothing.
- `UPDATE: packages/sdk/src/host/sleep.ts:248` - the refusal adds that text after "a client watches it: ".
- `UPDATE: packages/sdk/src/host/sleep.ts:432` - the other reader checks for an answer.
- `UPDATE: packages/sdk/test/session-sleep.test.ts` - the refusal's text.

## Steps

1. Rename `watched` to `watching`, and make it answer `${channel} watched by client ${clientId}`.
2. Add ` on socket ${socket}` when the connection has a `socket`.
3. Answer `undefined` where no connection watches the session.
4. Make the refusal at line 248 read `a client watches it: ${watcher}`.
5. Make the reader at line 432 test `watching(uri) !== undefined`.

## Validation

- A refused idle sleep logs the channel, the client id and the socket of the watching connection.
- The text for a connection with no `socket` names no socket.
- `node tools/test-run.mjs packages/sdk/test/session-sleep.test.ts` passes.

## Resume

- Done: `watched` is now `watching`, answering the first watcher as `${channel} watched by client ${clientId}`. It adds ` on socket ${socket}` where one exists.
- Done: the refusal reads `a client watches it: ${watcher}`, and the `release` reader tests `watching(uri) !== undefined`.
- Checked: `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass; `node tools/test-run.mjs packages/sdk/test/session-sleep.test.ts` passes (41 tests).
