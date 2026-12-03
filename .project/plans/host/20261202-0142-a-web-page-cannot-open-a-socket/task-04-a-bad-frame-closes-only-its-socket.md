---
title: A bad frame closes only its socket
status: done
depends: []
layer: "sdk listen"
refs:
  - "[code://packages/sdk/src/listen.ts#L540-L551](../../../../packages/sdk/src/listen.ts#L540-L551) - the Node socket's listeners"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/webSocketTransport.ts#L83 - VS Code's `error` listener
---

## Objective

A socket on the Node branch has an `error` listener, so a bad frame closes that socket and the daemon goes on.

## Files

- `UPDATE: packages/sdk/src/listen.ts:540-551` - `socket.on('error', ...)` closes the connection.
- `UPDATE: packages/sdk/test/listen.test.ts` - the bad frame case.

## Steps

1. Write a test that sends a frame with bad UTF-8 to a Node listener, and see the process end.
2. Add an `error` listener that stops the watch and closes the peer and the connection.
3. Run the test again, and see one socket close while another stays open.

## Validation

- The bad frame closes its socket, and a second client still gets answers.
- `node tools/test-run.mjs packages/sdk/test/listen.test.ts` passes.

## Resume

Done. The Node branch adds an `error` listener to each socket, which stops the watch and closes the peer and the connection. A bad UTF-8 frame closes only that socket, and the daemon goes on. The test sends a masked bad-UTF-8 frame, and checks that the socket closes with 1007 while a second client is still answered. The `NodeSocket` type gains the `error` overload.
