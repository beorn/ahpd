---
title: A model call says its speed
status: todo
depends: []
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/session/stream.ts#L158-L186](../../../../packages/agent-claude/src/session/stream.ts#L158-L186) - `message_start` and `message_delta`"
  - "[code://packages/agent-claude/src/session/parts.ts#L159-L169](../../../../packages/agent-claude/src/session/parts.ts#L159-L169) - `sayUsage`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentModelCallMeta.ts - the shape and its checks
---

## Objective

Each `chat/usage` after a Claude model call carries `_meta['vscode.modelCall']` for that call: its ids, model, duration, time to first token and output tokens.

## Files

- `UPDATE: packages/agent-claude/src/session/stream.ts:158-186` - note the call's start time, ids and `ttft_ms`, and its output tokens at `message_delta`.
- `UPDATE: packages/agent-claude/src/session/parts.ts:159-169` - add the last call's record to the usage's `_meta`.
- `UPDATE: packages/agent-claude/test/` - the usage suite; find it with `rg -ln "chat/usage" packages/agent-claude/test`.

## Steps

1. At `message_start`, keep the time, the event's `session_id` and `uuid`, the `message.id` and the model.
2. Keep `ttft_ms` from the first stream event that carries it.
3. At `message_delta`, set `durationMs` and `outputTokens` for that call.
4. Add `vscode.modelCall` with `schemaVersion: 1` beside the existing `_meta` keys.
5. Keep each id at most 256 characters, as VS Code's reader accepts.

## Validation

- A fake SDK turn with two calls sends each call's record after its `message_delta`.
- The record passes VS Code's `readAgentModelCallDiagnostics` checks: both required ids, numbers at or above zero.
- The turn's total usage stays as it was.

## Resume

