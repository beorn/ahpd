---
title: A full budget asks in the chat
status: todo
depends: [task-01-a-call-reserves-room-before-it-acts.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/asking.ts#L1-L60](../../../../packages/sdk/src/host/asking.ts#L1-L60) - the host's questions"
  - "[code://packages/sdk/src/host/shellauth.ts#L243-L255](../../../../packages/sdk/src/host/shellauth.ts#L243-L255) - `unattended`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/orchestrationLimitGate.ts#L158-L196 - the question
---

## Objective

A session tool at a full budget asks in the calling chat with "Allow N More", "Allow for This Session" and "Don't Allow".
Calls at one limit of one budget share the question.

## Files

- `UPDATE: packages/sdk/src/host/tooling.ts:1412-1468` - `room` asks before it refuses, and holds allowances per budget and limit.
- `UPDATE: packages/sdk/src/host/shellauth.ts:243-255` - `unattended` is exported.
- `CREATE: packages/sdk/test/orchestration-ask.test.ts` - the cases in *Validation*.

## Steps

1. Refuse as today when `unattended` answers true or the chat has no running turn.
2. Ask a single-select question through `asking`, with VS Code's title, message and three options.
3. Put the limit's maximum in "Allow N More", and mark it recommended.
4. Share one open question among the calls at the same budget and limit.
5. Let a waiting call go ahead only while its own turn runs.
6. End the question when the asking chat's turn ends, and let the other chats' calls ask again.
7. Add N to the budget's allowance on "Allow N More".
8. Lift the budget's limit until restart on "Allow for This Session".
9. Refuse on "Don't Allow" with "Do not retry unless the user asks you to."
10. Add `userAllowedMore` to an allowed call's result, with VS Code's sentence.
11. End every open question when `agentOrchestrationLimits` turns off.

## Validation

- `orchestration-ask.test.ts`: a full budget asks once for two calls, and "Allow 100 More" lets both through.
- "Allow for This Session" lets the next 200 calls through with no question.
- "Don't Allow" refuses with the sentence.
- Autopilot and auto-reply refuse with no question.
- The end of the asking turn ends the question.
- `node tools/test-run.mjs packages/sdk/test/orchestration-ask.test.ts` passes.

## Resume
