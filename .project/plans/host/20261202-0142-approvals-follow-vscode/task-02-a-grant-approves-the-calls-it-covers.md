---
title: A grant approves the calls it covers
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/spawn.ts#L694-L725](../../../../packages/sdk/src/host/spawn.ts#L694-L725) - where a question is decided"
  - "[code://packages/sdk/src/host/chatactions.ts#L2270-L2330](../../../../packages/sdk/src/host/chatactions.ts#L2270-L2330) - where a grant is kept"
  - "[code://packages/sdk/src/types/session.ts#L791](../../../../packages/sdk/src/types/session.ts#L791) - `confirm`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentSideEffects.ts#L1852-L1910 - VS Code's check
---

## Objective

After a config change, a kept grant or Allow All, the host approves each of its waiting questions that the rules now allow.

## Files

- `UPDATE: packages/sdk/src/host/spawn.ts:694-725` - a question that waits keeps its `asked` approval and whether it is managed.
- `UPDATE: packages/sdk/src/host/chatactions.ts:2270-2330` - a kept grant and Allow All start the check.
- `CREATE: packages/sdk/src/host/pendingcheck.ts` - the check, one question at a time, with a cancel.
- `UPDATE: packages/sdk/src/host.ts` - a root, session or chat config change starts the check.
- `CREATE: packages/sdk/test/pending-approvals.test.ts` - the cases in *Validation*.

## Steps

1. Keep each waiting question's `asked` approval by its tool call id, and drop it when the question ends.
2. Skip a managed ask, an ask that needs a person and a client tool's question.
3. Read each other question's approval against the rules now, one at a time.
4. Call the backend's `confirm` with `'host_policy'` where `autoApprovalOf` now approves it.
5. Say the approval on the chat as policy approves a new question.
6. Start the check on a root, session or chat config change, on a kept grant and on Allow All.
7. Cancel a check in flight when a newer change arrives.

## Validation

- `pending-approvals.test.ts`: two waiting `Read` questions, and Allow in this Session on one approves the other.
- Allow All approves every waiting question of the session but a managed ask.
- A question that an ask rule made stays waiting after Allow All.
- A client tool's question stays waiting.
- Two config changes in a row run one full check.
- `node tools/test-run.mjs packages/sdk/test/pending-approvals.test.ts` passes.

## Resume
