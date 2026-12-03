---
title: The steer is captured on CLI 2.1.325
status: done
depends: []
layer: "agent-claude tests"
refs:
  - "[code://packages/agent-claude/test/agent-claude-late-steer.test.ts](../../../../packages/agent-claude/test/agent-claude-late-steer.test.ts) - how the 2.1.301 captures were made and trimmed"
---

## Objective

Two captures of the bundled CLI 2.1.325 on `haiku` show what a steer does. One is at the first text delta, and one at a tool call.

## Files

- `CREATE: packages/agent-claude/test/fixtures/claude-steer-first-delta-2-1-325.jsonl` - a steer sent at the first text delta of a turn with no tool call.
- `CREATE: packages/agent-claude/test/fixtures/claude-steer-tool-call-2-1-325.jsonl` - a steer sent at the tool call of a turn running `sleep 4`.

## Steps

1. Run the bundled CLI through the SDK this package depends on, model `haiku`, with `includePartialMessages`.
2. Send a steer with `priority: 'now'` at the first text delta of a turn with no tool call.
3. Send a steer with `priority: 'now'` at the tool call of a turn running `sleep 4`.
4. Keep every frame each run sends, with its `user_message_uuids` and its `result`.
5. Trim the captures as the header of `agent-claude-late-steer.test.ts` says.

## Validation

- Each capture holds the turn's frames, each `result`, and the frames that answer the steer.
- The task's *Resume* says whether 2.1.325 aborts the stream at each point, and which prompts each `result` names.

## Resume

Run by the reviewer on 2026-12-03 with the SDK 0.3.325 and its bundled CLI 2.1.325, model `haiku`, streaming input with `includePartialMessages`. The script is `/home/softov/tmp/steerrun/run.mjs`. The fixtures keep every frame but the rate limit events and stderr, with `system/init` trimmed and thinking signatures shortened.

On 2.1.325 a steer sent with `priority: 'now'` preempts the turn at once, at either point:

| Point | First `result` | The prompt's command | Then |
| --- | --- | --- | --- |
| First text delta | `success`, `terminal_reason: aborted_streaming`, names the prompt | `cancelled` | the steer runs as a command of its own, after a second `system/init`, and its `result` names the steer |
| Tool call | `success`, `terminal_reason: aborted_tools`, names the prompt | `cancelled` | the same; the cut tool call is run again under the steer |

The 2.1.301 captures folded a steer at a tool call into the running command, so the CLI changed. The CLI never held a steer until the turn ended. A steer that waits that long was never handed to it, so the backend's decline or the host's handoff holds it. The prompt was `3500e740-...` and `63ae2f36-...`, the steer `95b3d8db-...` and `eee4ba54-...`, in the first-delta and tool-call captures.
