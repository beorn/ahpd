---
title: A full budget asks in the chat
status: done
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

- **Done so far:** `room` in `packages/sdk/src/host/tooling.ts` asks the person when the committed times have spent a budget, through `ctx.asks` on the calling chat. One question is shared per budget and limit, and each call goes ahead only while its own turn runs. "Allow N More" adds the limit's own maximum to the budget once per shared answer, "Allow for This Session" lifts it until this host restarts, and "Don't Allow" refuses with "Do not retry unless the user asks you to." A person is not asked under `unattended` or with no running turn: the call is refused as before. An allowed call's result carries `userAllowedMore`, which `send_message` answers in its JSON and the create tools append to their text. `orchestrationLimitsOff` settles every open question, and `actions.ts` calls it when a root push turns `agentOrchestrationLimits` off. `unattended` is exported from `shellauth.ts`, the protocol's option carries `recommended`, and the three `ToolCall` results intersect `AllowedMore`. Seven cases in `packages/sdk/test/orchestration-ask.test.ts`; task-01's racing case in `sessiontools.test.ts` now has the second call ask and answers "Don't Allow".
- **Next action:** [task-03-session-tools-load-on-demand.md](task-03-session-tools-load-on-demand.md).
- **Open questions:** none.
- **Watch out for:** the texts are VS Code's at `9f04a0193e28`, read by the review on 2026-12-02 from `orchestrationLimitGate.ts` L83-L90 and L176-L224: the title ("Message Limit Reached", "Session Limit Reached", "Chat Limit Reached"), the message with its three bullets and the `chat.agentHost.agentOrchestrationLimits` line, the `userAllowedMore` sentence, and the refusal after "Don't Allow". The host says "session tree" where its budget is the tree, as its other refusals do. A cancel of the question is a "Don't Allow", as VS Code reads any answer but an accept; a question whose asking turn ended asks again in another chat whose turn still runs, as VS Code's `unanswered` does.
