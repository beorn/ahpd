---
title: A hook-denied call is marked
status: todo
depends:
  - task-01-a-hook-outcome-is-a-notice.md
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/query.ts#L1400](../../../../packages/agent-claude/src/session/query.ts#L1400) - the turn's `result`"
  - "[code://packages/agent-claude/src/session/stream.ts#L779](../../../../packages/agent-claude/src/session/stream.ts#L779) - a tool call's completion"
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - `sdk.d.ts#L5995-L5999` `SDKPermissionDenial`; `#L6002` the denials `permission_denied` leaves out
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentToolCallMeta.ts#L135-L141 - `{hookType, source?}`
---

## Objective

The one tool call a PreToolUse hook denied carries `_meta['vscode.deniedByHook']`, and no other call does.

## Files

- `UPDATE: packages/agent-claude/src/session/query.ts:1400` - read `permission_denials` and `permission_denied`, and keep ahpd's own denials per turn.
- `UPDATE: packages/agent-claude/src/session/stream.ts:779` - add the mark to the call.
- `UPDATE: packages/agent-claude/test/` - the tool call suite; find it with `rg -ln "toolCallComplete" packages/agent-claude/test`.

## Steps

1. Run a real CLI with a PreToolUse hook that denies `Read`, and one more call that ahpd denies itself.
2. Check whether `result.permission_denials` names the hook-denied call's `tool_use_id`.
3. If no message carries that id, stop, write the findings in *Resume*, and ask Softov.
4. Check whether the mark can still reach the call after its completion, as AHP allows.
5. If it cannot, stop and ask Softov with the findings.
6. Keep per turn the ids ahpd denied in `canUseTool`, and the ids each `permission_denied` named.
7. At `result`, mark each other id in `permission_denials` with `{ hookType: 'PreToolUse' }`.
8. Add `source` only when the run shows where the hook came from and that it failed.

## Validation

- A fake SDK case: ahpd, a rule and a hook each deny a call; only the hook's carries the mark.
- A turn with no denial marks nothing.
- The real run's findings are in this task's *Resume*.

## Resume

The real CLI run at 0.3.325 on `haiku` found both denials, and no mark reaches a completed call.

- A PreToolUse hook that denies `Read` sends `hook_response` with `hook_name: "PreToolUse:Read"` and `outcome: "success"`.
- Its stdout carries `permissionDecision: "deny"`, and it names no `tool_use_id`.
- It arrives before the call's `tool_result`, whose content is `"PreToolUse:Read hook error: Read denied by the test hook"` with `is_error: true`.
- That `tool_result` also carries `tool_result_meta` with `permission_decision: { decision: "reject", source: "hook", reason_type: "hook" }`.
- A `canUseTool` denial of `Write` gives a `tool_result` of `"Write denied by the host"`, with `source: "user_reject"`.
- No `system/permission_denied` came for either call.
- `result.permission_denials` lists both calls by `tool_use_id`, after both completed.
- The AHP reducer ignores `chat/toolCallComplete` and `chat/toolCallContentChanged` for a completed call, so a mark set at `result` cannot reach the call.
- Step 5 stops here, and Softov answered 2026-12-02: "Wait for the SDK".
- The task stays `todo` until the SDK puts the call id on the hook's message or emits the denial before the call completes.

