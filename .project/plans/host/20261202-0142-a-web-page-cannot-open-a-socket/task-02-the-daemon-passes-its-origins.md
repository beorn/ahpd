---
title: The daemon passes its origins
status: todo
depends: [task-01-the-socket-refuses-a-foreign-origin.md]
layer: "server"
refs:
  - "[code://packages/server/src/commands/run.ts#L142-L158](../../../../packages/server/src/commands/run.ts#L142-L158) - `apiOrigins`"
  - "[code://packages/server/src/commands/run.ts#L2287-L2297](../../../../packages/server/src/commands/run.ts#L2287-L2297) - the `listen` call"
---

## Objective

The daemon hands `listen` the API's allow list at the bound port, plus the origins of VS Code desktop and ahp-desk.

## Files

- `UPDATE: packages/server/src/commands/run.ts:142-158` - `apiOrigins` adds the two apps' origins.
- `UPDATE: packages/server/src/commands/run.ts:2287-2297` - the `listen` call passes `origins`.
- `UPDATE: packages/server/test/server-http.test.ts` - the cases in *Validation*.

## Steps

1. Connect VS Code desktop to a host, and record the `Origin` its handshake sends.
2. Connect ahp-desk on Linux, macOS and Windows where you can, and record each `Origin`.
3. Stop and ask Softov when a value differs from `vscode-file://vscode-app`, `ahpw://localhost` or `http://ahpw.localhost`.
4. Add the recorded values to `apiOrigins`.
5. Pass `apiOrigins` to `listen` as a function of the bound port.

## Validation

- A handshake with each of the three origins connects.
- A handshake with an `--origin` value connects, and one with an unlisted value gets 403.
- `node tools/test-run.mjs packages/server/test/server-http.test.ts` passes.
- VS Code desktop and ahp-desk connect to a built daemon, checked by hand.

## Resume
