---
title: A steer reaches the running turn
status: done
depends: [task-01-the-steer-is-captured-on-2-1-325.md]
layer: "agent-claude, sdk host"
refs:
  - "[code://packages/sdk/src/host/queuedrain.ts#L193-L290](../../../../packages/sdk/src/host/queuedrain.ts#L193-L290) - the handoff"
  - "[code://packages/agent-claude/src/session/turns.ts#L484-L501](../../../../packages/agent-claude/src/session/turns.ts#L484-L501) - the decline"
---

## Objective

A steer sent while a Claude turn runs tool calls goes to the CLI at once and is folded into that turn, as in 0.15.

## Files

- `UPDATE: packages/agent-claude/test/agent-claude-late-steer.test.ts` - a case that steers a running turn through the host's handoff, from the task 01 capture.
- `UPDATE: packages/agent-claude/src/session/query.ts` - a result that names no prompt, from a CLI that names the others, ends no turn.
- `CREATE: packages/agent-claude/test/fixtures/claude-steer-background-2-1-325.jsonl` - a turn with background commands, and the CLI's own command for a notification.

## Steps

1. Write a case that sends a steer at the tool call of a running turn, through the host.
2. Check that the case fails on `origin/main`: the steer stays pending until the turn ends.
3. Run the case at `v0.15.0` with `git bisect`, and find the first commit where it fails.
4. Stop and ask Softov if that commit is not in `agent-claude` or the host's queue.
5. Undo the cause in that change, and keep what the change was for.
6. Run the late-steer cases and the queue cases again.

## Validation

- The new case passes, and fails with the cause put back.
- `node tools/test-run.mjs packages/agent-claude` passes.
- `node tools/test-run.mjs packages/sdk/test/queue-drain.test.ts` passes, where that file exists.

## Resume

On 2026-12-03 the host cases built from the tool call, first delta and message start captures, and a second turn of a session, all hand the steer to the CLI at once on `origin/main`: neither the decline in `sendSteeringMessage` nor `handSteering` holds it, and `priority: 'now'` and the SDK 0.3.325 were already in `v0.15.0`. So no bisect was run. The failing case came from the background capture: a `result` that names no prompt, which the CLI sends for a background task's notification, hit "answers every yielded entry" in `query.ts` and ended the host's turn while the CLI went on, and `prompt.turn` then no longer named an active turn, so every steer was declined until the real end. A result that names no prompt, whose command's own `status` frame or first message named none, from a CLI that has named prompts before, is now a command of the CLI's own and ends nothing. A looser rule (any names-none result from a CLI that has named prompts) broke `host-catalogue.test.ts`, whose failed turn's result names nothing, so the rule needs the command's own frames to name none too. The case fails with that put back.
